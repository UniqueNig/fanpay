import { Router } from "express";
import { env } from "../config/env.js";
import { body, validationResult } from "express-validator";
import { requireAuth } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { maskawasubBuyData, resolveProviderId } from "../services/maskawasub.js";
import {
  setsubBuyAirtime, setsubVerifyMeter, setsubPayElectricity,
  setsubVerifyCable, setsubBuyCable, setsubBuyExamPin, setsubBuyData,
  setsubFindTransaction, resolveSetsubProviderId, SETSUB_NETWORKS,
} from "../services/setsub.js";
import {
  resolveSetsubPlanPrice, listSetsubCatalog, getElectricityRate,
  listSetsubBroadbandCatalog, resolveBroadbandPlanPrice,
} from "../services/setsubPricing.js";
import { debitWallet, creditWallet } from "../services/wallet.js";
import { verifyTransactionPin } from "../services/pin.js";
import { getSettings, assertNotMaintenance, assertServiceEnabled } from "../services/settings.js";
import { previewCoupon, recordRedemption } from "../services/coupons.js";
import { getAirtimeRate, resolveDataPlanPrice, listDataCatalog } from "../services/maskawasubPricing.js";
import { resolveEffectivePrice } from "../services/developerPricing.js";
import { safeCheckAndUnlock } from "../services/growthEngine.js";
import { reportPurchaseFailure } from "../services/purchaseAlerts.js";
import { BETTING_MIN_AMOUNT, listBettingCompanies, findBettingCompany, topuphubbValidateBetting, topuphubbBuyBetting } from "../services/topuphubb.js";
import { reconcileOneVtuTransaction } from "../jobs/reconcileVtu.js";
import { User } from "../models/User.js";
import { Transaction } from "../models/Transaction.js";
import { KycSubmission } from "../models/KycSubmission.js";

const router = Router();

const PIN_RULE = body("pin").isString().matches(/^\d{4}$/).withMessage("A valid 4-digit PIN is required.");
const COUPON_RULE = body("couponCode").optional().isString().trim();

// Floors on a user-typed amount — mirrors src/utils/helpers.js's
// AIRTIME_MIN_AMOUNT/ELECTRICITY_MIN_AMOUNT, enforced here too since the
// frontend's disabled-Pay-button is a UX nicety, not a real guard (a direct
// API call bypasses it entirely). Airtime's ₦100 is Setsub's own stated
// minimum; electricity's ₦1,000 is FanFi's own floor.
const AIRTIME_MIN_AMOUNT = 100;
const ELECTRICITY_MIN_AMOUNT = 1000;

// Unverified accounts can hold and receive money freely — the fraud/AML
// risk is in moving it back out as something resellable (airtime especially),
// which is exactly what CBN's own tiered-KYC framework caps for bank
// accounts too. Verified accounts (an approved KycSubmission) are exempt
// entirely; admin-editable limits live in AppSettings.kyc.
async function assertWithinKycLimit(uid, userId, chargeAmount, settings) {
  const submission = await KycSubmission.findOne({ uid, status: "verified" }).select("_id").lean();
  if (submission) return;

  const { unverifiedPerTransactionLimit, unverifiedDailyLimit } = settings.kyc || {};
  if (chargeAmount > unverifiedPerTransactionLimit) {
    throw new ApiError(
      403,
      `Unverified accounts can spend up to ₦${unverifiedPerTransactionLimit.toLocaleString()} per transaction. Complete KYC verification to increase this.`
    );
  }

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const [{ total } = { total: 0 }] = await Transaction.aggregate([
    {
      $match: {
        userId,
        type: "debit",
        reference: { $regex: /^(AIR|DATA|BILL|EXAM)-/ },
        createdAt: { $gte: startOfToday },
      },
    },
    { $group: { _id: null, total: { $sum: "$amount" } } },
  ]);

  if (total + chargeAmount > unverifiedDailyLimit) {
    throw new ApiError(
      403,
      `Unverified accounts can spend up to ₦${unverifiedDailyLimit.toLocaleString()} per day on airtime, data, bills, and result checker pins. Complete KYC verification to increase this, or try again tomorrow.`
    );
  }
}

// The balance check here is a fast-fail UX nicety only — it runs outside any
// transaction, so it can't be trusted against two concurrent requests. The
// real, atomic guard is debitWallet, which callers below now run BEFORE the
// Maskawasub purchase call (refunding if that call then fails) rather than
// after — see the comment at each call site for why that order matters.
// `chargeAmount` is the fee/markup-inclusive total actually charged, not the
// Maskawasub face value — callers compute that first from settings + coupon.
async function requireBalanceAndPin(uid, chargeAmount, pin, settings) {
  // Defense-in-depth, not the primary guarantee — every caller already
  // computes chargeAmount from a trusted server-side rate/catalog lookup,
  // never a raw client-supplied price. This exists purely as a floor so a
  // pricing misconfiguration (e.g. an admin fat-fingering sellingPrice to 0
  // or negative in the Pricing Catalog) can never slip through as a
  // zero-cost purchase or, worse, a negative chargeAmount that debitWallet
  // would interpret as a credit (it does `balance -= amount`).
  if (!(chargeAmount > 0)) throw new ApiError(400, "Invalid purchase amount.");
  const user = await User.findOne({ uid });
  if (!user) throw new ApiError(404, "User not found.");
  if (user.suspended) throw new ApiError(403, "This account has been suspended.");
  if (user.balance < chargeAmount) throw new ApiError(400, "Insufficient balance.");
  await assertWithinKycLimit(uid, user._id, chargeAmount, settings);
  await verifyTransactionPin(uid, pin);
  return user;
}

// The message shown to the customer on ANY provider-side purchase failure —
// deliberately generic. Maskawasub/VTpass errors routinely say things a
// customer has no business seeing (FanFi's own wholesale balance, internal
// plan/refill ids, etc. — see the 2026-08-08 conversation this was built
// from) and, worse, are easy to misread as being about the CUSTOMER's own
// wallet ("Insufficient balance") when they're actually about FanFi's
// provider account. The real detail still reaches the admin — see
// reportPurchaseFailure below — just never the customer.
const GENERIC_PURCHASE_FAILURE_MESSAGE =
  "We couldn't complete this purchase right now. Your wallet has already been refunded — please try again in a few minutes, or contact support if this keeps happening.";

// The initial purchase call can fail on FanFi's side (a timeout, a dropped
// connection, an ambiguous 5xx) even after Setsub has already received and
// started processing the request server-side — every Setsub purchase is
// asynchronous by nature (services/setsub.js's assertSuccess: `status: true`
// only ever means "accepted", never "delivered"), so a slow or missing HTTP
// response is completely normal, not proof of failure. Refunding on ANY
// thrown error without checking risks a genuine double-loss: the customer
// keeps the refund AND the delivered airtime/data/token, while Setsub still
// debits FanFi's own provider balance for it regardless (reported live,
// 2026-08-29 — a real Campus Booster purchase Setsub actually delivered
// after FanFi had already timed out and refunded the customer; the same
// thing was suspected earlier with electricity, which settles slowly too).
//
// Setsub's transaction list is matched by `request_id`, which is always
// exactly this purchase's own `ref` (see setsubFindTransaction) — checked
// here before ever refunding. ANY record at all (regardless of its status —
// success, still processing, even an explicit failure) means Setsub
// genuinely has this request; trust that over the failed HTTP call rather
// than refund blind, and let it resolve exactly like any other async
// purchase (jobs/reconcileVtu.js's cron sweep, or an admin's manual
// Requery). Only a genuinely empty result — Setsub has no record of this
// request_id — is treated as a real failure worth refunding immediately.
//
// A false negative here (Setsub received it but hasn't indexed it into the
// list endpoint yet) isn't a dead end: the cron sweep keeps re-checking
// every 5 minutes regardless of how this first check went, and its own
// give-up window (see reconcileVtu.js's GIVE_UP_AFTER_MS) is what eventually
// refunds a purchase that truly never reached Setsub, so money doesn't stay
// stuck in limbo forever either.
async function setsubMayHaveReceived(ref) {
  try {
    return (await setsubFindTransaction(ref)) != null;
  } catch {
    // Can't confirm either way (Setsub's own list endpoint is also down
    // right now) — the safer default is NOT to refund blind. Deferring to
    // the cron sweep costs a few minutes' delay; an incorrect immediate
    // refund can cost real money outright.
    return true;
  }
}

// Debits atomically first (closing the double-spend race a post-purchase
// debit would leave open — see requireBalanceAndPin above), then attempts
// the Maskawasub/VTpass purchase. On failure, refunds the debit — unless
// it's a Setsub purchase Setsub itself confirms it actually received (see
// setsubMayHaveReceived above), in which case this returns normally instead,
// same as a successful call, and the caller's existing "mark processing"
// handling takes it from there. On a genuine failure, reports the real
// provider error to the admin (SystemLog + throttled email — never to the
// customer), and throws a sanitized error so the route's existing
// catch/next(err) handling sees a safe, generic message instead of whatever
// the provider actually said.
async function debitThenPurchase(uid, amount, ref, title, category, meta, purchase, provider) {
  await debitWallet(uid, amount, ref, title, category, meta);
  try {
    const result = await purchase();
    await safeCheckAndUnlock(uid);
    return result;
  } catch (err) {
    if (provider === "setsub" && (await setsubMayHaveReceived(ref))) return null;
    // A provider with no status lookup (TopUpHubb) that may have processed it
    // anyway: keep the debit, flag it for an admin to confirm or refund by hand.
    if (err.mayHaveReceived) {
      reportPurchaseFailure({
        provider, product: title, uid, reference: ref,
        rawMessage: `UNCONFIRMED, not refunded. Check the provider dashboard, then resolve it in Admin > VTU Transactions. Detail: ${err.publicMessage || err.message}`,
      });
      return null;
    }

    await creditWallet(uid, amount, ref + "_refund", `Refund: failed ${title}`, "↩️", {
      reason: "vtu_purchase_failed",
    });
    reportPurchaseFailure({
      provider, product: title, uid, reference: ref,
      rawMessage: err.publicMessage || err.message || "Unknown error",
    });
    throw new ApiError(502, GENERIC_PURCHASE_FAILURE_MESSAGE);
  }
}

function checkValidation(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ error: errors.array()[0].msg });
    return false;
  }
  return true;
}

// Real Maskawasub plan ids — the frontend must call this before letting a
// user pick a data bundle, rather than guessing an id. Response shape kept
// close to the old VTpass-backed version (variation_code/name/
// variation_amount) so the frontend needed minimal changes — variation_code
// is just the plan's Maskawasub id as a string here instead of a VTpass
// code — plus planType/validity/sizeLabel added on for the plan picker's
// type-filter tabs and per-plan validity display.
router.get("/data-plans/:network", requireAuth, async (req, res, next) => {
  try {
    const networkKey = req.params.network.toLowerCase();
    if (!(await resolveProviderId("network", networkKey))) throw new ApiError(400, `Unknown network: ${req.params.network}`);
    const rows = await listDataCatalog(networkKey, { includeOffCatalog: false });
    res.json({
      content: {
        varations: rows.filter((r) => r.active).map((r) => ({
          variation_code: r.variationCode, name: r.label, variation_amount: String(r.sellingPrice),
          plan_type: r.planType, validity: r.validity, size: r.sizeLabel,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get("/cable-plans/:provider", requireAuth, async (req, res, next) => {
  try {
    const serviceID = await resolveSetsubProviderId("cable", req.params.provider);
    if (!serviceID) throw new ApiError(400, `Unknown cable provider: ${req.params.provider}`);
    const rows = await listSetsubCatalog("cable", serviceID);
    res.json({
      content: {
        varations: rows.filter((r) => r.active).map((r) => ({
          variation_code: r.variationCode, name: r.label, variation_amount: String(r.sellingPrice),
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// WAEC and JAMB, both via Setsub now — NECO isn't offered (confirmed against
// GET /services/waec and /services/jamb, 2026-08-11: no separate NECO
// endpoint or package exists). Unlike VTpass, Setsub's JAMB purchase is a
// generic e-PIN with no candidate Profile ID involved at all — so, unlike
// before, both rows here go through the exact same purchase flow, no
// serviceID-based branching needed client-side (see the now-removed
// /verify-jamb route and src/pages/ResultChecker.jsx's simplified flow).
router.get("/exam-plans", requireAuth, async (req, res, next) => {
  try {
    const [waecRows, jambRows] = await Promise.all([listSetsubCatalog("exam", "waec"), listSetsubCatalog("exam", "jamb")]);
    const rows = [...waecRows, ...jambRows];
    res.json({
      content: {
        varations: rows.filter((r) => r.active).map((r) => ({
          variation_code: r.variationCode, name: r.label, variation_amount: String(r.sellingPrice),
          serviceID: r.serviceID,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Mifi/router broadband plans — a genuinely separate Setsub catalog from
// the /data-plans above (which is still Maskawasub, regular SIM data).
// MTN and Airtel have real broadband plans on Setsub; GLO has no true
// broadband but does return its "Campus Booster" data promo through this
// same catalog (confirmed live, 2026-08-26) — routes/Recharge.jsx's Buy
// Data page merges those in for GLO instead of surfacing them here, since
// "Broadband" reads as router-only to someone shopping for a cheap phone
// data bundle. Kept as its own route/reference prefix (not folded into
// /data-plans) since it's still a different provider catalog/purchase
// pipeline under the hood.
router.get("/broadband-plans/:network", requireAuth, async (req, res, next) => {
  try {
    const networkKey = req.params.network.toLowerCase();
    const rows = await listSetsubBroadbandCatalog(networkKey);
    res.json({
      content: {
        varations: rows.filter((r) => r.active).map((r) => ({
          variation_code: r.variationCode, name: r.label, variation_amount: String(r.sellingPrice),
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Confirms the smartcard belongs to a real active subscription and returns
// the customer's name, so the frontend can show "Paying for: X" before the
// user confirms. Unlike VTpass (HTTP 200 with the failure buried in
// `content.error`), Setsub genuinely throws (HTTP 422) on an invalid
// smartcard — services/setsub.js's setsubVerifyCable already turns that into
// a clean ApiError, so this just lets it propagate to next(err); the
// frontend's existing `.catch(() => {})` on this call already treats any
// rejection the same as a null result (see src/pages/Bills.jsx).
router.get("/verify-cable/:provider/:smartCardNumber", requireAuth, async (req, res, next) => {
  try {
    const serviceID = await resolveSetsubProviderId("cable", req.params.provider);
    if (!serviceID) throw new ApiError(400, `Unknown cable provider: ${req.params.provider}`);
    const content = await setsubVerifyCable({ cable_type: serviceID, card_no: req.params.smartCardNumber });
    res.json({
      customerName: content?.customer?.Customer_Name || null,
      status: content?.customer?.Status || null,
      dueDate: content?.customer?.Due_Date || null,
    });
  } catch (err) {
    next(err);
  }
});

// Same idea for electricity meters — needs an extra "type" param
// (prepaid/postpaid) that cable doesn't.
router.get("/verify-electricity/:provider/:meterNumber", requireAuth, async (req, res, next) => {
  try {
    const serviceID = await resolveSetsubProviderId("electricity", req.params.provider);
    if (!serviceID) throw new ApiError(400, `Unknown electricity provider: ${req.params.provider}`);
    const type = req.query.type === "postpaid" ? "postpaid" : "prepaid";
    const content = await setsubVerifyMeter({ service_type: serviceID, meter_type: type, meter_no: req.params.meterNumber });
    // Confirmed live (2026-08-20) against a real sandbox meter verify call:
    // Setsub's electricity verify response is top-level PascalCase
    // (Customer_Name, Address) — unlike cable's verify, which nests
    // lowercase keys under a "customer" object (see verify-cable below).
    // Kept the original lowercase read as a fallback rather than deleting
    // it outright, since it's unconfirmed whether live ever differs.
    res.json({
      customerName: content?.Customer_Name || content?.customer_name || null,
      address: content?.Address || content?.address || null,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/airtime",
  requireAuth,
  [
    body("network").isString().trim().notEmpty(),
    body("phone").isString().trim().isLength({ min: 10, max: 11 }),
    body("amount").isFloat({ min: AIRTIME_MIN_AMOUNT }).withMessage(`Minimum airtime amount is ₦${AIRTIME_MIN_AMOUNT}.`),
    PIN_RULE,
  ],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const { network, phone, amount, pin } = req.body;
      const networkKey = network.toLowerCase();
      // Setsub's `network` field IS FanFi's own key directly (mtn/airtel/
      // glo/9mobile) — no id-mapping table needed, just a validity check.
      if (!SETSUB_NETWORKS.includes(networkKey)) throw new ApiError(400, `Unknown network: ${network}`);

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "airtime");

      // Setsub sells airtime below face value — that wholesale spread is the
      // actual source of profit. Rates are configured per network in the
      // admin Pricing Catalog (services/maskawasubPricing.js's
      // getAirtimeRate — name predates this migration, still the right home
      // since it just reads/seeds a ProductPrice row), as a percent of face
      // value, seeded from Setsub's own live discounts table; an
      // unconfigured network defaults to 100/100 (sell at face value, zero
      // recorded margin). No coupon support — there's no safe way to cap a
      // further stacked discount without knowing Setsub's real wholesale
      // rate for this account.
      const rate = await getAirtimeRate(networkKey);
      const buyingPrice = amount * (rate.buyingPrice / 100);
      // Approved live-API developers get the same wholesale-ish rate on
      // their regular dashboard purchases too, not just via /api/v1/* —
      // see services/developerPricing.js.
      const effectiveRate = (await resolveEffectivePrice(req.uid, rate)) / 100;
      const chargeAmount = amount * effectiveRate;

      await requireBalanceAndPin(req.uid, chargeAmount, pin, settings);

      const requestId = Date.now().toString();
      const ref = "AIR-" + requestId;
      const title = `${network.toUpperCase()} Airtime – ${phone}`;

      await debitThenPurchase(
        req.uid,
        chargeAmount,
        ref,
        title,
        "📱",
        { network, phone, amount, buyingPrice, sellingPrice: chargeAmount },
        () => setsubBuyAirtime({ network: networkKey, phone_number: phone, amount, requestId: ref }),
        "setsub"
      );

      // Setsub purchases are always async ("processing", never immediately
      // "successful" — confirmed live 2026-08-11, see services/setsub.js's
      // assertSuccess) — jobs/reconcileVtu.js's existing pending-transaction
      // sweep (same one Maskawasub's cable purchases already rely on)
      // confirms or refunds this once Setsub actually resolves it.
      await Transaction.updateOne({ reference: ref }, { $set: { "meta.deliveryStatus": "processing" } });

      res.json({ success: true, status: "processing", requestId, reference: ref, amountCharged: chargeAmount });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/data",
  requireAuth,
  [
    body("network").isString().trim().notEmpty(),
    body("phone").isString().trim().isLength({ min: 10, max: 11 }),
    body("variationCode").isString().trim().notEmpty(),
    PIN_RULE,
  ],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const { network, phone, variationCode, pin } = req.body;
      const networkKey = network.toLowerCase();
      const networkId = await resolveProviderId("network", networkKey);
      if (!networkId) throw new ApiError(400, `Unknown network: ${network}`);

      const planId = Number(variationCode);
      if (!Number.isInteger(planId)) throw new ApiError(400, "Invalid plan selected.");

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "data");

      // Authoritative price resolved server-side — a client-supplied amount
      // is never trusted here, since data bundles have a real fixed
      // Maskawasub price per plan id (unlike airtime's free-typed amount).
      // Also confirms planId actually belongs to networkKey.
      const priced = await resolveDataPlanPrice(networkKey, planId);
      const chargeAmount = await resolveEffectivePrice(req.uid, priced);

      await requireBalanceAndPin(req.uid, chargeAmount, pin, settings);

      const requestId = Date.now().toString();
      const ref = "DATA-" + requestId;
      const title = `${network.toUpperCase()} Data – ${phone}`;

      const maskawasubRes = await debitThenPurchase(
        req.uid,
        chargeAmount,
        ref,
        title,
        "📶",
        { network, phone, variationCode, buyingPrice: priced.buyingPrice, sellingPrice: priced.sellingPrice },
        () => maskawasubBuyData({ network: networkId, mobile_number: phone, plan: planId }),
        "maskawasub"
      );

      await Transaction.updateOne(
        { reference: ref },
        {
          $set: {
            "meta.maskawasubId": maskawasubRes?.id,
            "meta.deliveryStatus": maskawasubRes?.Status,
            "meta.apiResponse": maskawasubRes?.api_response,
          },
        }
      );

      res.json({ success: true, status: maskawasubRes?.Status, requestId, reference: ref, amountCharged: chargeAmount });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/bill",
  requireAuth,
  [
    body("billType").isIn(["electricity", "cable"]),
    body("provider").isString().trim().notEmpty(),
    // Required for electricity (customer types any amount); ignored for
    // cable, which resolves its authoritative price server-side below.
    body("amount").optional().isFloat({ gt: 0 }),
    // Kept as a required field for now even though Setsub's electricity/
    // cable endpoints don't actually take a phone param (confirmed against
    // the collection, 2026-08-11 — VTpass did) — harmless to keep collecting
    // it (still shown on the confirm screen) but it no longer reaches the
    // provider or gets stored; a real candidate for removal later.
    body("phone").isString().trim().isLength({ min: 10, max: 11 }).withMessage("A valid phone number is required."),
    body("meterNumber").optional().isString().trim(),
    body("smartCardNumber").optional().isString().trim(),
    body("meterType").optional().isString().trim(),
    body("variationCode").optional().isString().trim(),
    // Purely informational — whatever name/address was shown during the
    // verify step, carried through so it shows on the transaction receipt.
    // Not used for fund routing, so trusting the client here doesn't create
    // a money-movement risk.
    body("accountName").optional().isString().trim(),
    body("address").optional().isString().trim(),
    COUPON_RULE,
    PIN_RULE,
  ],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const { billType, provider, meterNumber, smartCardNumber, amount, meterType, variationCode, phone, accountName, address, couponCode, pin } = req.body;

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "bills");

      let chargeAmount, faceValue, couponResult = null, discount = 0, buyingPrice = null, sellingPrice = null;
      let purchaseCall;

      // Generated up front (not after pricing) — Setsub's purchase endpoints
      // require a unique request_id in the payload itself. Reused as-is for
      // the internal transaction reference so there's one id to look up on
      // both sides (see services/setsub.js's setsubFindTransaction, which
      // matches on this exact value).
      const requestId = Date.now().toString();
      const ref = "BILL-" + requestId;

      if (billType === "electricity") {
        const serviceID = await resolveSetsubProviderId("electricity", provider);
        if (!serviceID) throw new ApiError(400, `Unknown electricity provider: ${provider}`);

        if (!(amount >= ELECTRICITY_MIN_AMOUNT)) throw new ApiError(400, `Minimum electricity amount is ₦${ELECTRICITY_MIN_AMOUNT.toLocaleString()}.`);
        faceValue = amount;

        // Percent-of-face-value model, same as airtime (see
        // setsubPricing.js's getElectricityRate) — replaced the old flat-fee
        // model, which silently assumed Setsub charges FanFi exactly face
        // value for electricity. It doesn't: a real ₦1,000 purchase only
        // debited Setsub's wallet ₦990 (confirmed 2026-08-21), a real 1%
        // wholesale discount this app was never capturing or tracking.
        const rate = await getElectricityRate();
        buyingPrice = faceValue * (rate.buyingPrice / 100);
        const sellPercent = await resolveEffectivePrice(req.uid, rate);
        const grossCharge = faceValue * (sellPercent / 100);
        couponResult = await previewCoupon(couponCode, req.uid, grossCharge - buyingPrice);
        discount = couponResult?.discount || 0;
        chargeAmount = grossCharge - discount;
        sellingPrice = chargeAmount;

        const type = meterType === "postpaid" ? "postpaid" : "prepaid";
        purchaseCall = () =>
          setsubPayElectricity({
            service_type: serviceID, meter_type: type, meter_no: meterNumber,
            amount: faceValue, customer_name: accountName, requestId: ref,
          });
      } else {
        const serviceID = await resolveSetsubProviderId("cable", provider);
        if (!serviceID) throw new ApiError(400, `Unknown cable provider: ${provider}`);
        if (!variationCode) throw new ApiError(400, "A bouquet must be selected.");

        // Same catalog-based, tamper-proof pricing as data purchases — never
        // trusts a client-supplied amount. No coupon support, same reasoning
        // as data: no safe cap without knowing Setsub's real wholesale rate.
        const priced = await resolveSetsubPlanPrice("cable", serviceID, variationCode);
        faceValue = priced.buyingPrice;
        chargeAmount = await resolveEffectivePrice(req.uid, priced);
        buyingPrice = priced.buyingPrice;
        sellingPrice = priced.sellingPrice;

        purchaseCall = () =>
          setsubBuyCable({
            cable_type: serviceID, card_no: smartCardNumber || meterNumber,
            package: variationCode, requestId: ref,
          });
      }

      await requireBalanceAndPin(req.uid, chargeAmount, pin, settings);

      const category = billType === "electricity" ? "⚡" : "📺";

      // meterType/variationCode below aren't shown on the receipt for their
      // own sake — they're what lets a "repeat this purchase" action (see
      // TransactionDetailModal.jsx) restore the exact same meter type /
      // bouquet instead of only the number, which was previously all that
      // was stored.
      const meta = billType === "electricity"
        ? {
            provider, billType, meterNumber, meterType: meterType || "prepaid", accountName: accountName || null,
            address: address || null,
            // "fee" keeps its original customer-facing meaning (the extra
            // paid over the requested face value) even though it's no
            // longer a flat, separately-configured number — it's just
            // chargeAmount minus faceValue now. buyingPrice/sellingPrice
            // are the real figures AdminFinance.jsx's margin calculation
            // reads (same fields cable already populates).
            amount: faceValue, fee: chargeAmount - faceValue, buyingPrice, sellingPrice,
            couponCode: couponResult ? couponResult.coupon.code : null, couponDiscount: discount,
          }
        : { provider, billType, smartCardNumber, variationCode, accountName: accountName || null, buyingPrice, sellingPrice };

      const purchaseRes = await debitThenPurchase(
        req.uid, chargeAmount, ref, `${provider} ${billType}`, category, meta, purchaseCall, "setsub"
      );

      // Best-effort only — confirmed live (2026-08-11) that Setsub's
      // sandbox purchase response comes back with an empty `data` (no
      // token/units at all, even for a request that was otherwise
      // accepted), unlike its own documented example. If production
      // populates these immediately, they're captured here; if not (same as
      // sandbox), they stay null and — IMPORTANT, unresolved — there is no
      // confirmed way to retrieve them afterward either: GET
      // /user/transactions' rows (see setsubFindTransaction) carry no
      // token/pin field in the documented or observed shape, only status/
      // desc/amount. Worth confirming directly with Setsub before relying on
      // this for real customers — see the 2026-08-11 conversation this was
      // built from.
      // Sandbox purchases confirmed (2026-08-20, real call) to always
      // return data: null regardless of outcome, so this field's real
      // casing can't be confirmed the same way verify-electricity's was —
      // Customer_Name/Address turned out to be PascalCase, not the
      // lowercase originally assumed, so PascalCase is checked here too on
      // the same evidence (Setsub's API is consistently PascalCase
      // elsewhere), but this specific field remains unconfirmed.
      const electricityToken = purchaseRes?.Token || purchaseRes?.token || null;

      // Setsub's own verify step (this file's /verify-cable, /verify-
      // electricity, both backed by setsub.js) is what actually confirmed
      // this name before payment — trusted as the primary source, same as
      // the VTpass-era version of this route did.
      const confirmedName = accountName || null;

      await Transaction.updateOne(
        { reference: ref },
        {
          $set: {
            // Always "processing" — Setsub purchases are async by design
            // (see services/setsub.js's assertSuccess); jobs/reconcileVtu.js
            // resolves this later via setsubFindTransaction.
            "meta.deliveryStatus": "processing",
            "meta.electricityToken": electricityToken,
            ...(confirmedName ? { "meta.accountName": confirmedName, "meta.confirmedName": true } : {}),
          },
        }
      );

      if (couponResult) await recordRedemption(couponResult.coupon._id, req.uid, ref);

      res.json({
        success: true, status: "processing", requestId, reference: ref,
        electricityToken, confirmedName, amountCharged: chargeAmount,
      });
    } catch (err) {
      next(err);
    }
  }
);

// WAEC and JAMB — takes both variationCode and serviceID from the
// /exam-plans list rather than hardcoding either, same pattern cable
// purchases already use. Unlike VTpass, Setsub's JAMB purchase does NOT take
// a candidate Profile ID at all (confirmed against the Setsub Reseller API
// collection, 2026-08-11) — it's a generic e-PIN purchase, same shape as
// WAEC, so there's no more branching between the two here (see
// src/pages/ResultChecker.jsx for the matching frontend simplification).
router.post(
  "/exam",
  requireAuth,
  [
    body("serviceID").isIn(["waec", "jamb"]).withMessage("Unknown exam type."),
    body("variationCode").isString().trim().notEmpty().withMessage("Select an exam type."),
    PIN_RULE,
  ],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const { serviceID, variationCode, pin } = req.body;

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "exam");

      // Same catalog-based, tamper-proof pricing as data/cable — never
      // trusts a client-supplied amount.
      const priced = await resolveSetsubPlanPrice("exam", serviceID, variationCode);
      const chargeAmount = await resolveEffectivePrice(req.uid, priced);

      await requireBalanceAndPin(req.uid, chargeAmount, pin, settings);

      const requestId = Date.now().toString();
      const ref = "EXAM-" + requestId;
      const title = priced.label;

      const purchaseRes = await debitThenPurchase(
        req.uid,
        chargeAmount,
        ref,
        title,
        "🎓",
        { examName: priced.label, serviceID, buyingPrice: priced.buyingPrice, sellingPrice: priced.sellingPrice },
        () => setsubBuyExamPin({ exam_type: serviceID, package: variationCode, requestId: ref }),
        "setsub"
      );

      // Best-effort only, same caveat as the electricity token above —
      // confirmed live (2026-08-11) that Setsub's sandbox purchase response
      // comes back with an empty `data`, so `pin`/`serial` are frequently
      // null here regardless of whether the purchase itself went through.
      // No confirmed way to recover them afterward either — worth
      // confirming directly with Setsub before relying on this.
      // Checking PascalCase too — see the electricity token comment above.
      const pinCode = purchaseRes?.Pin || purchaseRes?.pin || null;
      const serialNumber = purchaseRes?.Serial || purchaseRes?.serial || null;

      await Transaction.updateOne(
        { reference: ref },
        {
          $set: {
            // Always "processing" — see the /bill route's identical note.
            "meta.deliveryStatus": "processing",
            "meta.pin": pinCode,
            "meta.serialNumber": serialNumber,
          },
        }
      );

      res.json({
        success: true, status: "processing", requestId, reference: ref,
        pin: pinCode, serialNumber, amountCharged: chargeAmount,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/broadband",
  requireAuth,
  [
    body("network").isString().trim().notEmpty(),
    body("phone").isString().trim().isLength({ min: 10, max: 11 }),
    body("variationCode").isString().trim().notEmpty(),
    PIN_RULE,
  ],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const { network, phone, variationCode, pin } = req.body;
      const networkKey = network.toLowerCase();

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "broadband");

      // Same catalog-based, tamper-proof pricing as cable/exam — never
      // trusts a client-supplied amount.
      const priced = await resolveBroadbandPlanPrice(networkKey, variationCode);
      const chargeAmount = await resolveEffectivePrice(req.uid, priced);

      await requireBalanceAndPin(req.uid, chargeAmount, pin, settings);

      const requestId = Date.now().toString();
      const ref = "BBAND-" + requestId;

      const purchaseRes = await debitThenPurchase(
        req.uid,
        chargeAmount,
        ref,
        priced.label,
        "📡",
        { network: networkKey, phone, variationCode, buyingPrice: priced.buyingPrice, sellingPrice: priced.sellingPrice },
        () => setsubBuyData({ network: networkKey, phone_number: phone, plan_id: Number(variationCode), requestId: ref }),
        "setsub"
      );

      // Setsub's own data purchase response shape hasn't been independently
      // confirmed the way electricity's provider_summary.service.token was
      // (2026-08-20) — sandbox testing this route is exactly how that gets
      // confirmed, same as everything else Setsub this session. Always
      // "processing" for now, same reasoning as every other Setsub purchase:
      // jobs/reconcileVtu.js resolves it later via setsubFindTransaction.
      await Transaction.updateOne(
        { reference: ref },
        { $set: { "meta.deliveryStatus": "processing" } }
      );

      res.json({
        success: true, status: "processing", requestId, reference: ref, amountCharged: chargeAmount,
      });
    } catch (err) {
      next(err);
    }
  }
);

// ---- Betting wallet funding (TopUpHubb) ----
// Website-first: the Android app hides it unless AppSettings.appFeatures.betting
// is switched on (Google Play restricts gambling-related money movement).

router.get("/betting/options", requireAuth, async (req, res, next) => {
  try {
    const settings = await getSettings();
    res.json({
      companies: await listBettingCompanies(),
      minAmount: BETTING_MIN_AMOUNT,
      fee: settings.pricing?.bettingFeeFlat || 0,
      // Off until TOPUPHUBB_API_KEY is set, so customers never fill in a form that can't go through.
      enabled: settings.servicesEnabled?.betting !== false && !!env.topuphubbApiKey,
      showInApp: !!settings.appFeatures?.betting,
    });
  } catch (err) {
    next(err);
  }
});

router.get("/verify-betting/:company/:userId", requireAuth, async (req, res, next) => {
  try {
    const company = req.params.company;
    if (!(await findBettingCompany(company))) throw new ApiError(400, "Unknown betting company.");
    const userId = req.params.userId.trim();
    if (!/^[A-Za-z0-9_-]{3,40}$/.test(userId)) throw new ApiError(400, "Enter a valid betting user ID.");
    const { customerName } = await topuphubbValidateBetting({ company, userId });
    res.json({ verified: true, customerName });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/betting",
  requireAuth,
  [
    body("company").isString().trim().notEmpty(),
    body("userId").isString().trim().matches(/^[A-Za-z0-9_-]{3,40}$/).withMessage("Enter a valid betting user ID."),
    body("amount").isInt({ min: BETTING_MIN_AMOUNT, max: 500000 }).withMessage(`Amount must be a whole number from ₦${BETTING_MIN_AMOUNT}.`),
    PIN_RULE,
  ],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const company = req.body.company.trim();
      const userId = req.body.userId.trim();
      const amount = Number(req.body.amount);
      const { pin } = req.body;
      const companyInfo = await findBettingCompany(company);
      if (!companyInfo) throw new ApiError(400, "Unknown betting company.");

      const settings = await getSettings();
      assertNotMaintenance(settings);
      assertServiceEnabled(settings, "betting");

      // The betting account receives exactly `amount`; any admin-set fee is on top.
      const fee = settings.pricing?.bettingFeeFlat || 0;
      const chargeAmount = amount + fee;
      await requireBalanceAndPin(req.uid, chargeAmount, pin, settings);

      // Re-validate server-side so a stale or mistyped ID never gets funded.
      const { customerName, validationReference } = await topuphubbValidateBetting({ company, userId });

      const requestId = Date.now().toString();
      const ref = "BET-" + requestId;
      const companyName = companyInfo.name;
      const title = `${companyName} Wallet – ${userId}`;

      const result = await debitThenPurchase(
        req.uid,
        chargeAmount,
        ref,
        title,
        "🏆",
        { company: companyName, companyCode: company, bettingUserId: userId, accountName: customerName, amount, fee, buyingPrice: amount, sellingPrice: chargeAmount },
        () => topuphubbBuyBetting({ company, userId, amount, requestId: ref, validationReference }),
        "topuphubb"
      );

      // null = TopUpHubb's answer never arrived; held for an admin to resolve.
      const status = result ? "successful" : "processing";
      await Transaction.updateOne(
        { reference: ref },
        { $set: { "meta.deliveryStatus": status, ...(result?.order_id ? { "meta.providerOrderId": result.order_id } : {}) } }
      );

      res.json({ success: true, status, requestId, reference: ref, amountCharged: chargeAmount, accountName: customerName });
    } catch (err) {
      next(err);
    }
  }
);

// Self-service, on-demand version of the admin "Requery" button — scoped to
// the caller's OWN transaction only. Lets the purchase success screen
// (Bills.jsx) poll for a few seconds right after payment to catch a fast
// electricity token/units resolution live, instead of making every customer
// dig into Transaction History to see something that often shows up within
// seconds. Skips the actual Setsub call entirely once already resolved, so
// repeated polling after resolution is cheap and doesn't hammer the
// upstream provider.
router.post("/requery/:reference", requireAuth, async (req, res, next) => {
  try {
    const user = await User.findOne({ uid: req.uid }).select("_id").lean();
    if (!user) throw new ApiError(404, "Account not found.");

    const txn = await Transaction.findOne({ reference: req.params.reference, userId: user._id });
    if (!txn) throw new ApiError(404, "Transaction not found.");

    const PENDING_STATUSES = ["pending", "initiated", "processing"];
    if (txn.meta?.deliveryStatus && !PENDING_STATUSES.includes(txn.meta.deliveryStatus)) {
      return res.json({
        status: txn.meta.deliveryStatus,
        electricityToken: txn.meta?.electricityToken || null,
        electricityUnits: txn.meta?.electricityUnits || null,
        pin: txn.meta?.pin || null,
        serialNumber: txn.meta?.serialNumber || null,
      });
    }

    await reconcileOneVtuTransaction(txn);
    const fresh = await Transaction.findById(txn._id).lean();
    res.json({
      status: fresh.meta?.deliveryStatus || "processing",
      electricityToken: fresh.meta?.electricityToken || null,
      electricityUnits: fresh.meta?.electricityUnits || null,
      pin: fresh.meta?.pin || null,
      serialNumber: fresh.meta?.serialNumber || null,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
