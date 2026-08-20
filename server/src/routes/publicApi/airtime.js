import { Router } from "express";
import { body, validationResult } from "express-validator";
import { requireApiKey, perKeyLimiter, logApiRequest } from "../../middleware/requireApiKey.js";
import { ApiError } from "../../middleware/errorHandler.js";
import { setsubBuyAirtime, SETSUB_NETWORKS } from "../../services/setsub.js";
import { getAirtimeRate } from "../../services/maskawasubPricing.js";
import { getSettings, assertNotMaintenance, assertServiceEnabled } from "../../services/settings.js";
import { requireApiKeyAndBalance, debitThenPurchaseApi, rejectSimulateOnLive } from "../../services/apiPurchase.js";
import { sandboxBuyAirtime } from "../../services/sandboxProvider.js";
import { Transaction } from "../../models/Transaction.js";
import { findIdempotentReplayTxn, recordIdempotencyKey } from "../../services/idempotency.js";

const router = Router();

function checkValidation(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ error: errors.array()[0].msg });
    return false;
  }
  return true;
}

router.post(
  "/airtime",
  requireApiKey,
  perKeyLimiter,
  logApiRequest,
  [
    body("network").isString().trim().notEmpty(),
    body("phone").isString().trim().isLength({ min: 10, max: 11 }),
    body("amount").isFloat({ gt: 0 }),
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
          amountCharged: replayTxn.amount,
          replayed: true,
        });
      }

      const { network, phone, amount, simulate } = req.body;
      rejectSimulateOnLive(req.apiKey, simulate);
      const networkKey = network.toLowerCase();
      if (!SETSUB_NETWORKS.includes(networkKey)) throw new ApiError(400, `Unknown network: ${network}`);

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "airtime");

      // Always the apiPrice tier here — requireApiKey already guarantees a
      // "live" request only ever reaches this point for an approved
      // developer, and sandbox requests use it too so a developer sees the
      // same numbers testing as they will in production.
      const rate = await getAirtimeRate(networkKey);
      const buyingPrice = amount * (rate.buyingPrice / 100);
      const chargeAmount = amount * ((rate.apiPrice ?? rate.buyingPrice) / 100);

      await requireApiKeyAndBalance(req.apiKey, req.developer, chargeAmount);

      const requestId = Date.now().toString();
      const ref = "AIR-" + requestId;
      const title = `${network.toUpperCase()} Airtime – ${phone} (API)`;

      const isSandbox = req.apiKey.environment === "sandbox";
      const result = await debitThenPurchaseApi({
        apiKey: req.apiKey,
        developer: req.developer,
        amount: chargeAmount,
        reference: ref,
        title,
        category: "📱",
        meta: { network, phone, amount, buyingPrice, sellingPrice: chargeAmount, source: "developer_api", apiKeyId: req.apiKey._id },
        purchase: () =>
          isSandbox
            ? sandboxBuyAirtime({ network: networkKey, mobile_number: phone, amount, simulate })
            : setsubBuyAirtime({ network: networkKey, phone_number: phone, amount, requestId: ref }),
      });

      // Setsub purchases are always async ("processing", never immediately
      // "successful" — see services/setsub.js) — jobs/reconcileVtu.js
      // resolves this later. FanFi's own dev-sandbox simulator (isSandbox)
      // is immediate, unlike the real Setsub sandbox, so it keeps reporting
      // its own Status/id/api_response fields as before.
      const deliveryStatus = isSandbox ? result?.Status : "processing";
      await Transaction.updateOne(
        { reference: ref },
        { $set: { "meta.providerId": result?.id, "meta.deliveryStatus": deliveryStatus, "meta.apiResponse": result?.api_response } }
      );
      await recordIdempotencyKey(req.developer._id, idempotencyKey, ref);

      res.json({ success: true, status: deliveryStatus, requestId, reference: ref, amountCharged: chargeAmount });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
