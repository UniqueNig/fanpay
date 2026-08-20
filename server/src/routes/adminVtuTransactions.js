import { Router } from "express";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { ApiError } from "../middleware/errorHandler.js";
import { Transaction } from "../models/Transaction.js";
import { reconcileOneVtuTransaction } from "../jobs/reconcileVtu.js";

const router = Router();

const TYPE_PREFIX = { airtime: "AIR-", data: "DATA-", bill: "BILL-", exam: "EXAM-" };

function shapeVtuTx(tx) {
  const type = tx.reference.startsWith("AIR-") ? "airtime"
    : tx.reference.startsWith("DATA-") ? "data"
    : tx.reference.startsWith("EXAM-") ? "exam"
    : "bill";
  const requestId = tx.reference.slice(tx.reference.indexOf("-") + 1);
  return {
    id: tx.reference,
    requestId,
    type,
    uid: tx.userId?.uid,
    amount: tx.amount,
    status: tx.meta?.deliveryStatus || "delivered",
    createdAt: tx.createdAt,
    network: tx.meta?.network,
    phone: tx.meta?.phone,
    provider: tx.meta?.provider,
    billType: tx.meta?.billType,
    billersCode: tx.meta?.billersCode,
    examName: tx.meta?.examName,
    pin: tx.meta?.pin,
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

    const filter = {};
    if (type === "all") {
      filter.reference = { $regex: /^(AIR|DATA|BILL|EXAM)-/ };
    } else if (TYPE_PREFIX[type]) {
      filter.reference = { $regex: new RegExp(`^${TYPE_PREFIX[type]}`) };
    } else {
      throw new ApiError(400, `Unknown type: ${type}`);
    }
    if (status !== "all") filter["meta.deliveryStatus"] = status;

    const total = await Transaction.countDocuments(filter);
    const docs = await Transaction.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(pageSize)
      .populate("userId", "uid")
      .lean();
    const nextCursor = skip + pageSize < total ? String(skip + pageSize) : null;

    res.json({ requests: docs.map(shapeVtuTx), nextCursor });
  } catch (err) {
    next(err);
  }
});

router.post("/:requestId/requery", requireAdmin, async (req, res, next) => {
  try {
    const { requestId } = req.params;
    const txn = await Transaction.findOne({
      reference: { $in: [`AIR-${requestId}`, `DATA-${requestId}`, `BILL-${requestId}`, `EXAM-${requestId}`] },
    });
    if (!txn) throw new ApiError(404, "No VTU transaction found with that request ID.");

    const status = await reconcileOneVtuTransaction(txn);
    res.json({ success: true, status: status || txn.meta?.deliveryStatus || "pending" });
  } catch (err) {
    next(err);
  }
});

export default router;
