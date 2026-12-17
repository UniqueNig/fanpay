import { Router } from "express";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { ApiError } from "../middleware/errorHandler.js";
import { Transaction } from "../models/Transaction.js";
import { body, validationResult } from "express-validator";
import { reconcileOneVtuTransaction, applyFinalStatus } from "../jobs/reconcileVtu.js";

const router = Router();

const TYPE_PREFIX = { airtime: "AIR-", data: "DATA-", bill: "BILL-", exam: "EXAM-", broadband: "BBAND-", betting: "BET-" };

// meta.deliveryStatus is never a fixed enum — it's whatever raw string each
// provider's own status field returns (services/setsub.js's "processing"/
// "success", services/maskawasub.js's own values), captured verbatim by
// jobs/reconcileVtu.js. This page's 5 status tabs (Initiated/Pending/
// Delivered/Failed/Reversed) are a taxonomy the UI invented for itself, not
// something ever literally written to the DB — filtering/displaying by the
// raw value directly (the original implementation) matched almost nothing,
// since "initiated" was never a real value (the real one is "processing"),
// and "reversed" is NEVER a real value at all (a refund is a separate
// "<reference>_refund" Transaction, not a status string on the original).
// Normalized here into the 5 buckets instead.
const INITIATED_VALUES = ["processing"];
const PENDING_VALUES = ["pending"];
const SUCCESS_VALUES = ["delivered", "success", "successful"]; // "delivered" is legacy VTpass-era data

function shapeVtuTx(tx, isReversed) {
  const type = tx.reference.startsWith("AIR-") ? "airtime"
    : tx.reference.startsWith("DATA-") ? "data"
    : tx.reference.startsWith("EXAM-") ? "exam"
    : tx.reference.startsWith("BBAND-") ? "broadband"
    : tx.reference.startsWith("BET-") ? "betting"
    : "bill";
  const requestId = tx.reference.slice(tx.reference.indexOf("-") + 1);
  const raw = tx.meta?.deliveryStatus;
  const status = isReversed ? "reversed"
    : SUCCESS_VALUES.includes(raw) ? "delivered"
    : PENDING_VALUES.includes(raw) ? "pending"
    : (!raw || INITIATED_VALUES.includes(raw)) ? "initiated"
    : "failed";
  return {
    id: tx.reference,
    requestId,
    type,
    uid: tx.userId?.uid,
    amount: tx.amount,
    status,
    createdAt: tx.createdAt,
    network: tx.meta?.network,
    phone: tx.meta?.phone,
    provider: tx.meta?.provider,
    billType: tx.meta?.billType,
    billersCode: tx.meta?.billersCode,
    examName: tx.meta?.examName,
    pin: tx.meta?.pin,
    company: tx.meta?.company,
    bettingUserId: tx.meta?.bettingUserId,
    accountName: tx.meta?.accountName,
  };
}

// Backed by the existing Transaction collection, filtered to VTU purchases
// (reference prefix AIR-/DATA-/BILL-/EXAM-) — no separate log needed since a
// Transaction is only ever created once Maskawasub returns at least a
// "pending" response (see services/wallet.js). Outright immediate
// failures (never charged, never recorded) won't appear here — that would
// need a pre-attempt log this app doesn't keep.
router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const { status = "all", type = "all", cursor = "", limit = "20" } = req.query;
    const pageSize = Math.min(Number(limit) || 20, 100);
    const skip = Number(cursor) || 0;

    // A failed purchase's auto-refund (services/wallet.js callers append
    // "_refund" to the original reference) is a separate credit Transaction
    // that inherits the same AIR-/DATA-/BILL-/EXAM- prefix, so the naive
    // regex below would sweep it into this purchase-attempt list too — it
    // carries none of shapeVtuTx's expected meta fields, so it rendered as a
    // blank row. Excluding it here doesn't hide anything — the refunded
    // purchase itself still shows, now correctly labeled "Reversed" below.
    const REFUND_EXCLUDE = "(?!.*_refund$)";
    let referencePrefix;
    if (type === "all") referencePrefix = "(AIR|DATA|BILL|EXAM|BBAND|BET)-";
    else if (TYPE_PREFIX[type]) referencePrefix = TYPE_PREFIX[type];
    else throw new ApiError(400, `Unknown type: ${type}`);

    const conditions = [{ reference: { $regex: new RegExp(`^${referencePrefix}${REFUND_EXCLUDE}`) } }];

    // "reversed" wins over every raw-status bucket regardless of what
    // meta.deliveryStatus literally says (mirrors shapeVtuTx below) — most
    // notably, routes/vtu.js's SYNCHRONOUS failure path refunds the wallet
    // immediately but never writes a terminal deliveryStatus on the original
    // transaction, so it would otherwise look "initiated" forever. Computed
    // once and excluded from every other bucket, not just "failed".
    let refundedOriginals = null;
    if (status !== "all") {
      const refundDocs = await Transaction.find({ reference: { $regex: /_refund$/ } }).select("reference").lean();
      refundedOriginals = [...new Set(refundDocs.map((r) => r.reference.replace(/_refund$/, "")))];
    }

    if (status === "reversed") {
      conditions.push({ reference: { $in: refundedOriginals } });
    } else if (status === "initiated") {
      conditions.push({ reference: { $nin: refundedOriginals } });
      conditions.push({ $or: [{ "meta.deliveryStatus": { $in: INITIATED_VALUES } }, { "meta.deliveryStatus": { $exists: false } }] });
    } else if (status === "pending") {
      conditions.push({ reference: { $nin: refundedOriginals } });
      conditions.push({ "meta.deliveryStatus": { $in: PENDING_VALUES } });
    } else if (status === "delivered") {
      conditions.push({ reference: { $nin: refundedOriginals } });
      conditions.push({ "meta.deliveryStatus": { $in: SUCCESS_VALUES } });
    } else if (status === "failed") {
      conditions.push({ reference: { $nin: refundedOriginals } });
      conditions.push({
        "meta.deliveryStatus": { $exists: true, $nin: [...SUCCESS_VALUES, ...PENDING_VALUES, ...INITIATED_VALUES] },
      });
    } else if (status !== "all") {
      throw new ApiError(400, `Unknown status: ${status}`);
    }

    const filter = conditions.length === 1 ? conditions[0] : { $and: conditions };

    const total = await Transaction.countDocuments(filter);
    const docs = await Transaction.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(pageSize)
      .populate("userId", "uid")
      .lean();
    const nextCursor = skip + pageSize < total ? String(skip + pageSize) : null;

    // Which of THIS page's rows are reversed — reuse the lookup above when
    // the status filter already computed it, otherwise a cheap page-scoped
    // lookup so "All" and the per-service tabs still show the right badge.
    let reversedSet;
    if (refundedOriginals) {
      reversedSet = new Set(status === "reversed" ? docs.map((d) => d.reference) : []);
    } else {
      const pageRefundRefs = docs.map((d) => `${d.reference}_refund`);
      const pageRefunds = await Transaction.find({ reference: { $in: pageRefundRefs } }).select("reference").lean();
      reversedSet = new Set(pageRefunds.map((r) => r.reference.replace(/_refund$/, "")));
    }

    res.json({ requests: docs.map((d) => shapeVtuTx(d, reversedSet.has(d.reference))), nextCursor });
  } catch (err) {
    next(err);
  }
});

router.post("/:requestId/requery", requireAdmin, async (req, res, next) => {
  try {
    const { requestId } = req.params;
    const txn = await Transaction.findOne({
      reference: { $in: [`AIR-${requestId}`, `DATA-${requestId}`, `BILL-${requestId}`, `EXAM-${requestId}`, `BBAND-${requestId}`, `BET-${requestId}`] },
    });
    if (!txn) throw new ApiError(404, "No VTU transaction found with that request ID.");

    const status = await reconcileOneVtuTransaction(txn);
    res.json({ success: true, status: status || txn.meta?.deliveryStatus || "pending" });
  } catch (err) {
    next(err);
  }
});

// Manual resolution for betting top-ups whose outcome TopUpHubb never
// confirmed (routes/vtu.js holds them as "processing" instead of refunding
// blind, since TopUpHubb has no status lookup). The admin checks the order in
// the TopUpHubb dashboard, then marks it delivered or refunds the customer.
// Refunds go through applyFinalStatus, which is idempotent on reference.
router.post(
  "/:requestId/resolve",
  requireAdmin,
  [body("action").isIn(["delivered", "refund"]).withMessage("action must be 'delivered' or 'refund'.")],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    try {
      const txn = await Transaction.findOne({ reference: `BET-${req.params.requestId}` });
      if (!txn) throw new ApiError(404, "No betting transaction found with that request ID.");
      if (txn.meta?.deliveryStatus !== "processing") throw new ApiError(400, "Only an unconfirmed (processing) betting top-up can be resolved by hand.");
      const status = req.body.action === "delivered" ? "successful" : "failed";
      await applyFinalStatus(txn, status, { resolvedBy: req.uid, resolvedAt: new Date().toISOString() });
      res.json({ success: true, status });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
