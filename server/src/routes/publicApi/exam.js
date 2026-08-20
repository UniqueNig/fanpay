import { Router } from "express";
import { body, validationResult } from "express-validator";
import { requireApiKey, perKeyLimiter, logApiRequest } from "../../middleware/requireApiKey.js";
import { setsubBuyExamPin } from "../../services/setsub.js";
import { resolveSetsubPlanPrice, listSetsubCatalog } from "../../services/setsubPricing.js";
import { getSettings, assertNotMaintenance, assertServiceEnabled } from "../../services/settings.js";
import { requireApiKeyAndBalance, debitThenPurchaseApi, rejectSimulateOnLive } from "../../services/apiPurchase.js";
import { sandboxBuyExamPin } from "../../services/sandboxProvider.js";
import { Transaction } from "../../models/Transaction.js";
import { findIdempotentReplayTxn, recordIdempotencyKey } from "../../services/idempotency.js";

// Third-party equivalent of routes/vtu.js's GET /exam-plans and POST /exam.
// Not in the developer API at all before this (2026-08-19). Unlike VTpass's
// JAMB, Setsub's JAMB purchase is a generic e-PIN with no candidate Profile
// ID involved — same simplification the consumer app already has.
const router = Router();

function checkValidation(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ error: errors.array()[0].msg });
    return false;
  }
  return true;
}

router.get("/exam-plans", requireApiKey, perKeyLimiter, logApiRequest, async (req, res, next) => {
  try {
    const [waecRows, jambRows] = await Promise.all([listSetsubCatalog("exam", "waec"), listSetsubCatalog("exam", "jamb")]);
    const rows = [...waecRows, ...jambRows];
    res.json({
      plans: rows.filter((r) => r.active).map((r) => ({
        serviceID: r.serviceID, variationCode: r.variationCode, name: r.label, amount: r.sellingPrice,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/exam",
  requireApiKey,
  perKeyLimiter,
  logApiRequest,
  [
    body("serviceID").isIn(["waec", "jamb"]).withMessage("Unknown exam type."),
    body("variationCode").isString().trim().notEmpty().withMessage("Select an exam type."),
    body("simulate").optional().isIn(["success", "failed", "pending"]),
  ],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const idempotencyKey = req.headers["idempotency-key"];
      const replayTxn = await findIdempotentReplayTxn(req.developer._id, idempotencyKey);
      if (replayTxn) {
        return res.json({
          success: true,
          status: replayTxn.meta?.deliveryStatus || "processing",
          requestId: replayTxn.reference.slice(replayTxn.reference.indexOf("-") + 1),
          reference: replayTxn.reference,
          pin: replayTxn.meta?.pin || null,
          serialNumber: replayTxn.meta?.serialNumber || null,
          amountCharged: replayTxn.amount,
          replayed: true,
        });
      }

      const { serviceID, variationCode, simulate } = req.body;
      rejectSimulateOnLive(req.apiKey, simulate);

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "exam");

      const priced = await resolveSetsubPlanPrice("exam", serviceID, variationCode);
      const chargeAmount = priced.apiPrice ?? priced.buyingPrice;

      await requireApiKeyAndBalance(req.apiKey, req.developer, chargeAmount);

      const requestId = Date.now().toString();
      const ref = "EXAM-" + requestId;
      const isSandbox = req.apiKey.environment === "sandbox";

      const result = await debitThenPurchaseApi({
        apiKey: req.apiKey,
        developer: req.developer,
        amount: chargeAmount,
        reference: ref,
        title: `${priced.label} (API)`,
        category: "🎓",
        meta: { examName: priced.label, serviceID, buyingPrice: priced.buyingPrice, sellingPrice: priced.sellingPrice, source: "developer_api", apiKeyId: req.apiKey._id },
        purchase: () =>
          isSandbox
            ? sandboxBuyExamPin({ exam_type: serviceID, package: variationCode, simulate })
            : setsubBuyExamPin({ exam_type: serviceID, package: variationCode, requestId: ref }),
      });

      const deliveryStatus = isSandbox ? result?.status : "processing";
      // Checking PascalCase too — see the electricity token comment in
      // publicApi/bill.js.
      const pinCode = result?.Pin || result?.pin || null;
      const serialNumber = result?.Serial || result?.serial || null;

      await Transaction.updateOne(
        { reference: ref },
        { $set: { "meta.deliveryStatus": deliveryStatus, "meta.pin": pinCode, "meta.serialNumber": serialNumber } }
      );
      await recordIdempotencyKey(req.developer._id, idempotencyKey, ref);

      res.json({ success: true, status: deliveryStatus, requestId, reference: ref, pin: pinCode, serialNumber, amountCharged: chargeAmount });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
