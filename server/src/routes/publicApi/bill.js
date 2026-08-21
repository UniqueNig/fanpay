import { Router } from "express";
import { body, validationResult } from "express-validator";
import { requireApiKey, perKeyLimiter, logApiRequest } from "../../middleware/requireApiKey.js";
import { ApiError } from "../../middleware/errorHandler.js";
import { resolveSetsubProviderId, setsubVerifyMeter, setsubVerifyCable, setsubPayElectricity, setsubBuyCable } from "../../services/setsub.js";
import { resolveSetsubPlanPrice, listSetsubCatalog, getElectricityRate } from "../../services/setsubPricing.js";
import { getSettings, assertNotMaintenance, assertServiceEnabled } from "../../services/settings.js";
import { requireApiKeyAndBalance, debitThenPurchaseApi, rejectSimulateOnLive } from "../../services/apiPurchase.js";
import { sandboxVerifyMeter, sandboxVerifyCable, sandboxPayElectricity, sandboxBuyCable } from "../../services/sandboxProvider.js";
import { Transaction } from "../../models/Transaction.js";
import { findIdempotentReplayTxn, recordIdempotencyKey } from "../../services/idempotency.js";

// Third-party equivalent of routes/vtu.js's /verify-cable, /verify-
// electricity, and POST /bill — electricity and cable weren't in the
// developer API at all before this (2026-08-19); airtime/data were the
// only two services exposed. Same ₦1,000 electricity floor as the consumer
// app (routes/vtu.js's ELECTRICITY_MIN_AMOUNT).
const ELECTRICITY_MIN_AMOUNT = 1000;

const router = Router();

function checkValidation(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ error: errors.array()[0].msg });
    return false;
  }
  return true;
}

router.get("/cable-plans/:provider", requireApiKey, perKeyLimiter, logApiRequest, async (req, res, next) => {
  try {
    const serviceID = await resolveSetsubProviderId("cable", req.params.provider);
    if (!serviceID) throw new ApiError(400, `Unknown cable provider: ${req.params.provider}`);
    const rows = await listSetsubCatalog("cable", serviceID);
    res.json({
      plans: rows.filter((r) => r.active).map((r) => ({ variationCode: r.variationCode, name: r.label, amount: r.sellingPrice })),
    });
  } catch (err) {
    next(err);
  }
});

router.get("/verify-cable/:provider/:smartCardNumber", requireApiKey, perKeyLimiter, logApiRequest, async (req, res, next) => {
  try {
    const serviceID = await resolveSetsubProviderId("cable", req.params.provider);
    if (!serviceID) throw new ApiError(400, `Unknown cable provider: ${req.params.provider}`);
    const simulate = req.query.simulate;
    rejectSimulateOnLive(req.apiKey, simulate);
    const content = req.apiKey.environment === "sandbox"
      ? await sandboxVerifyCable({ card_no: req.params.smartCardNumber, simulate })
      : await setsubVerifyCable({ cable_type: serviceID, card_no: req.params.smartCardNumber });
    res.json({ customerName: content?.customer?.Customer_Name || null });
  } catch (err) {
    next(err);
  }
});

router.get("/verify-electricity/:provider/:meterNumber", requireApiKey, perKeyLimiter, logApiRequest, async (req, res, next) => {
  try {
    const serviceID = await resolveSetsubProviderId("electricity", req.params.provider);
    if (!serviceID) throw new ApiError(400, `Unknown electricity provider: ${req.params.provider}`);
    const type = req.query.type === "postpaid" ? "postpaid" : "prepaid";
    const simulate = req.query.simulate;
    rejectSimulateOnLive(req.apiKey, simulate);
    const content = req.apiKey.environment === "sandbox"
      ? await sandboxVerifyMeter({ meter_no: req.params.meterNumber, simulate })
      : await setsubVerifyMeter({ service_type: serviceID, meter_type: type, meter_no: req.params.meterNumber });
    // Real Setsub returns top-level PascalCase (Customer_Name, Address);
    // FanFi's own sandbox simulator (services/sandboxProvider.js) returns
    // lowercase — checking both handles whichever one this call actually hit.
    res.json({
      customerName: content?.Customer_Name || content?.customer_name || null,
      address: content?.Address || content?.address || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/bill",
  requireApiKey,
  perKeyLimiter,
  logApiRequest,
  [
    body("billType").isIn(["electricity", "cable"]),
    body("provider").isString().trim().notEmpty(),
    body("amount").optional().isFloat({ gt: 0 }),
    body("meterNumber").optional().isString().trim(),
    body("smartCardNumber").optional().isString().trim(),
    body("meterType").optional().isString().trim(),
    body("variationCode").optional().isString().trim(),
    body("accountName").optional().isString().trim(),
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
          electricityToken: replayTxn.meta?.electricityToken || null,
          replayed: true,
        });
      }

      const { billType, provider, meterNumber, smartCardNumber, amount, meterType, variationCode, accountName, simulate } = req.body;
      rejectSimulateOnLive(req.apiKey, simulate);

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "bills");

      const isSandbox = req.apiKey.environment === "sandbox";
      let chargeAmount, faceValue, buyingPrice = null, sellingPrice = null;
      let purchaseCall;

      const requestId = Date.now().toString();
      const ref = "BILL-" + requestId;

      if (billType === "electricity") {
        const serviceID = await resolveSetsubProviderId("electricity", provider);
        if (!serviceID) throw new ApiError(400, `Unknown electricity provider: ${provider}`);
        if (!(amount >= ELECTRICITY_MIN_AMOUNT)) throw new ApiError(400, `Minimum electricity amount is ₦${ELECTRICITY_MIN_AMOUNT.toLocaleString()}.`);
        faceValue = amount;
        // Percent-of-face-value model now, same as the consumer app (see
        // routes/vtu.js and setsubPricing.js's getElectricityRate) — always
        // the apiPrice tier here, since every /api/v1 caller is
        // definitionally an API developer already.
        const rate = await getElectricityRate();
        buyingPrice = faceValue * (rate.buyingPrice / 100);
        chargeAmount = faceValue * ((rate.apiPrice ?? rate.buyingPrice) / 100);
        sellingPrice = chargeAmount;

        const type = meterType === "postpaid" ? "postpaid" : "prepaid";
        purchaseCall = () =>
          isSandbox
            ? sandboxPayElectricity({ meter_no: meterNumber, amount: faceValue, simulate })
            : setsubPayElectricity({ service_type: serviceID, meter_type: type, meter_no: meterNumber, amount: faceValue, customer_name: accountName, requestId: ref });
      } else {
        const serviceID = await resolveSetsubProviderId("cable", provider);
        if (!serviceID) throw new ApiError(400, `Unknown cable provider: ${provider}`);
        if (!variationCode) throw new ApiError(400, "A bouquet must be selected.");

        const priced = await resolveSetsubPlanPrice("cable", serviceID, variationCode);
        faceValue = priced.buyingPrice;
        chargeAmount = priced.apiPrice ?? priced.buyingPrice;
        buyingPrice = priced.buyingPrice;
        sellingPrice = priced.sellingPrice;

        purchaseCall = () =>
          isSandbox
            ? sandboxBuyCable({ card_no: smartCardNumber || meterNumber, package: variationCode, simulate })
            : setsubBuyCable({ cable_type: serviceID, card_no: smartCardNumber || meterNumber, package: variationCode, requestId: ref });
      }

      await requireApiKeyAndBalance(req.apiKey, req.developer, chargeAmount);

      const category = billType === "electricity" ? "⚡" : "📺";
      const meta = billType === "electricity"
        ? { provider, billType, meterNumber, meterType: meterType || "prepaid", accountName: accountName || null, amount: faceValue, buyingPrice, sellingPrice, source: "developer_api", apiKeyId: req.apiKey._id }
        : { provider, billType, smartCardNumber, variationCode, accountName: accountName || null, buyingPrice, sellingPrice, source: "developer_api", apiKeyId: req.apiKey._id };

      const result = await debitThenPurchaseApi({
        apiKey: req.apiKey,
        developer: req.developer,
        amount: chargeAmount,
        reference: ref,
        title: `${provider} ${billType} (API)`,
        category,
        meta,
        purchase: purchaseCall,
      });

      // Real Setsub purchases are always async ("processing" — see
      // services/setsub.js) — sandbox is synchronous/immediate, so it
      // reports whatever outcome `simulate` asked for right away.
      const deliveryStatus = isSandbox ? result?.status : "processing";
      // Checking PascalCase too — Setsub's electricity verify response
      // turned out to be Customer_Name/Address, not the lowercase
      // originally assumed (confirmed 2026-08-20); this field couldn't be
      // confirmed the same way (sandbox purchases return data: null), but
      // PascalCase is a reasonable bet given that pattern.
      const electricityToken = result?.Token || result?.token || null;

      await Transaction.updateOne(
        { reference: ref },
        { $set: { "meta.deliveryStatus": deliveryStatus, "meta.electricityToken": electricityToken } }
      );
      await recordIdempotencyKey(req.developer._id, idempotencyKey, ref);

      res.json({ success: true, status: deliveryStatus, requestId, reference: ref, amountCharged: chargeAmount, electricityToken });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
