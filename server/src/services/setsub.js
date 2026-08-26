import axios from "axios";
import { env } from "../config/env.js";
import { ApiError } from "../middleware/errorHandler.js";
import { ExtraVtuService } from "../models/ExtraVtuService.js";

// Replaces Maskawasub for airtime and VTpass for electricity/cable/WAEC/JAMB
// (2026-08-11) — data purchases stay on Maskawasub (see routes/vtu.js).
// Unlike either of those, Setsub authenticates with a login-based Bearer
// token (email/password), not a static API key — cachedToken is fetched
// once and reused; on a 401 (expired/invalidated — no expiry is documented
// anywhere in Setsub's collection) request() re-logs-in once and retries.
let cachedToken = null;

async function login() {
  try {
    const res = await axios.post(
      `${env.setsubBaseUrl}/auth/login`,
      { email: env.setsubEmail, password: env.setsubPassword },
      { headers: { Accept: "application/json", "Content-Type": "application/json" }, timeout: 15000 }
    );
    const token = res.data?.data?.token;
    if (!token) throw new ApiError(502, "Setsub login did not return a token.");
    cachedToken = token;
    return token;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("Setsub login error:", err.response?.data || err.message);
    throw new ApiError(502, "Could not authenticate with Setsub.");
  }
}

async function authHeaders() {
  if (!cachedToken) await login();
  return { Authorization: `Bearer ${cachedToken}`, Accept: "application/json", "Content-Type": "application/json" };
}

async function request(method, path, { params, data } = {}) {
  const attempt = async () => axios({ method, url: `${env.setsubBaseUrl}${path}`, params, data, headers: await authHeaders(), timeout: 30000 });
  try {
    return await attempt();
  } catch (err) {
    if (err.response?.status === 401 && cachedToken) {
      cachedToken = null; // force a fresh login on the retry
      return await attempt();
    }
    throw err;
  }
}

// Setsub's error shape is Laravel-standard: `{"message": "...", "errors":
// {field: ["msg"]}}` for validation (422), or `{"status": false, "message":
// "..."}` for business-logic failures (also 422 — e.g. "Insufficient wallet
// balance"). Either way, whatever this extracts becomes an ApiError that
// routes/vtu.js's debitThenPurchase sanitizes before it ever reaches a
// customer — see that file for why the raw provider message is deliberately
// never shown to them.
function extractErrorMessage(data) {
  if (!data) return null;
  if (data.errors) {
    const firstField = Object.values(data.errors)[0];
    if (Array.isArray(firstField) && firstField[0]) return firstField[0];
  }
  return data.message || null;
}

// `status: true` on a purchase means "accepted", NOT "delivered" — confirmed
// live (2026-08-11): the actual response message is "Your transaction is
// processing. Check your transactions table soon.", and the sandbox
// transaction list shows it sitting with `provider_summary.message:
// "Awaiting provider response."` afterward. Every Setsub purchase is
// therefore async by nature — callers (routes/vtu.js) must record
// deliveryStatus "processing", never "successful", straight off this return
// value; jobs/reconcileVtu.js is what later confirms or refunds it via
// setsubFindTransaction, same pattern already used for Maskawasub's cable
// purchases (which are also immediate-pending, confirmed asynchronously).
function assertSuccess(data, label) {
  if (data?.status === true) return data.data;
  throw new ApiError(502, extractErrorMessage(data) || `${label} could not be confirmed.`);
}

// FanFi's own network keys (mtn/airtel/glo/9mobile) are ALREADY exactly what
// Setsub's `network` field expects — confirmed against the collection's Get
// Data Plans response, which groups plans by these same 4 strings. Unlike
// Maskawasub (numeric ids) or VTpass (its own slugs), there's no id-mapping
// table to resolve for airtime at all, just a validity check.
export const SETSUB_NETWORKS = ["mtn", "airtel", "glo", "9mobile"];

// Electricity/cable DO need real translation — FanFi's pickers use full
// display names ("Ikeja Electric", "DSTV") as their internal keys (see
// src/utils/helpers.js's BILL_TYPES), Setsub wants its own slugs. Confirmed
// against the collection's documented DISCO table and cable_type examples.
// Same hardcoded-table-then-ExtraVtuService-fallback pattern
// maskawasub.js/vtpass.js already use, for a future admin-added provider.
export const SETSUB_SERVICE = {
  electricity: {
    "Ikeja Electric": "ikeja-electric",
    "Eko Electric": "eko-electric",
    "Abuja Electric": "abuja-electric",
    "Kano Electric": "kano-electric",
    "Enugu Electric": "enugu-electric",
    "Port Harcourt Electric": "portharcourt-electric",
    "Ibadan Electric": "ibadan-electric",
    "Kaduna Electric": "kaduna-electric",
    "Jos Electric": "jos-electric",
    "Benin Electric": "benin-electric",
    "Yola Electric": "yola-electric",
  },
  cable: { DSTV: "dstv", GOtv: "gotv", StarTimes: "startimes" },
};

export function lookupSetsubService(category, key) {
  const table = SETSUB_SERVICE[category];
  return table && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}

export async function resolveSetsubProviderId(category, key) {
  const hardcoded = lookupSetsubService(category, key);
  if (hardcoded) return hardcoded;
  const extra = await ExtraVtuService.findOne({ category, networkKey: key, active: true }).lean();
  return extra ? extra.serviceID : null;
}

export async function setsubBalance() {
  try {
    const res = await request("get", "/user");
    const balance = res.data?.wallet_balance;
    if (balance === undefined) throw new Error("Unexpected response shape from Setsub /user endpoint.");
    // wallet_balance is in KOBO, not Naira — confirmed live (2026-08-19): a
    // real ₦100 airtime purchase (₦97 after discount) dropped this field by
    // exactly 9700, and the sandbox account's "50000000.00" here matched its
    // OWN "wallet.balance":"₦500,000.00" nested field only once divided by
    // 100. Missing this the first time would have shown a Setsub balance
    // 100x too high on the admin dashboard, and — more seriously — silently
    // broken jobs/reconcileProviderBalance.js's fraud-detection math, which
    // compares this balance drop against FanFi's own recorded spend (in real
    // Naira) to catch unauthorized purchases.
    return { balance: parseFloat(balance) / 100 };
  } catch (err) {
    console.error("Setsub balance error:", err.response?.data || err.message);
    throw new ApiError(502, "Could not check Setsub balance.");
  }
}

// Used once, at setup, to seed a Setsub-native "% of face value" rate the
// same way services/maskawasubPricing.js's getAirtimeRate used to seed from
// Maskawasub's topuppercentage table — never in the hot path of a purchase.
export async function setsubAirtimeDiscounts() {
  try {
    const res = await request("get", "/services/airtime/discounts");
    return res.data?.data || [];
  } catch (err) {
    console.error("Setsub airtime discounts error:", err.response?.data || err.message);
    return []; // non-critical — caller falls back to 100% (no margin) if this fails
  }
}

// Confirmed real (2026-08-21): electricity gets a 1% reseller discount off
// face value — same shape as setsubAirtimeDiscounts, used the same way by
// setsubPricing.js's getElectricityRate to seed a genuine "% of face value"
// buying rate instead of the flat-fee-on-top-of-face-value model electricity
// used before this existed (which silently assumed zero wholesale discount).
export async function setsubUtilityDiscounts() {
  try {
    const res = await request("get", "/services/utility/discounts");
    return res.data?.data || [];
  } catch (err) {
    console.error("Setsub utility discounts error:", err.response?.data || err.message);
    return [];
  }
}

export async function setsubBuyAirtime({ network, phone_number, amount, requestId }) {
  try {
    const res = await request("post", "/services/airtime", {
      data: { network, phone_number, amount, request_id: requestId, transaction_pin: env.setsubTransactionPin },
    });
    return assertSuccess(res.data, "Airtime");
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("Setsub airtime error:", err.response?.data || err.message);
    throw new ApiError(502, extractErrorMessage(err.response?.data) || "Could not complete delivery. No charge made.");
  }
}

// A completely separate data catalog from Maskawasub's (routes/vtu.js's
// existing /data-plans, used for regular SIM data bundles) — Setsub has its
// own full data catalog per network, including MTN Mifi/router broadband
// plans (dataType: "BROADBAND GIFTING") Maskawasub doesn't offer at all.
// Only broadband is exposed anywhere in the app right now (2026-08-21) —
// this function itself returns everything, filtering to broadband happens
// in setsubPricing.js's listSetsubBroadbandCatalog, so the rest of Setsub's
// data catalog is available to wire up later without another provider call.
export async function setsubDataPlans() {
  try {
    const res = await request("get", "/services/data");
    return res.data?.data || {};
  } catch (err) {
    console.error("Setsub data plans error:", err.response?.data || err.message);
    throw new ApiError(502, "Could not load data plans. Try again.");
  }
}

// Confirmed live (2026-08-21) required fields via a deliberately incomplete
// sandbox call: plan_id, network, phone_number, request_id, transaction_pin
// — same shape as setsubBuyAirtime plus plan_id, not guessed.
export async function setsubBuyData({ network, phone_number, plan_id, requestId }) {
  try {
    const res = await request("post", "/services/data", {
      data: { network, phone_number, plan_id, request_id: requestId, transaction_pin: env.setsubTransactionPin },
    });
    return assertSuccess(res.data, "Data");
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("Setsub data purchase error:", err.response?.data || err.message);
    throw new ApiError(502, extractErrorMessage(err.response?.data) || "Could not complete delivery. No charge made.");
  }
}

// Confirmed live (2026-08-11): a bad meter number returns HTTP 422 with
// `status: false` — unlike VTpass, which returned HTTP 200 with the failure
// buried in `content.error`. Genuinely throws here, so callers rely on the
// exception, not an inline "error" field check like vtpassMerchantVerify's
// callers had to.
export async function setsubVerifyMeter({ service_type, meter_type, meter_no }) {
  try {
    const res = await request("post", "/services/utility/verify", { data: { service_type, meter_type, meter_no } });
    if (res.data?.status !== true) throw new ApiError(400, extractErrorMessage(res.data) || "Could not verify that meter number.");
    return res.data.data; // { customer_name, meter_number, address }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("Setsub meter verify error:", err.response?.data || err.message);
    throw new ApiError(400, extractErrorMessage(err.response?.data) || "Could not verify that meter number. Check it and try again.");
  }
}

export async function setsubPayElectricity({ service_type, meter_type, meter_no, amount, customer_name, requestId }) {
  try {
    const res = await request("post", "/services/utility", {
      data: { service_type, meter_type, meter_no, amount, customer_name, request_id: requestId, transaction_pin: env.setsubTransactionPin },
    });
    return assertSuccess(res.data, "Electricity");
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("Setsub electricity error:", err.response?.data || err.message);
    throw new ApiError(502, extractErrorMessage(err.response?.data) || "Could not complete delivery. No charge made.");
  }
}

// Unlike VTpass (separate verify + prices calls), Setsub's cable verify
// returns the customer AND the full package list in one response — see
// `data.packages[]` in the collection's Verify Card example.
export async function setsubVerifyCable({ cable_type, card_no }) {
  try {
    const res = await request("post", "/services/cable/verify", { data: { cable_type, card_no } });
    if (res.data?.status !== true) throw new ApiError(400, extractErrorMessage(res.data) || "Could not verify that smartcard number.");
    return res.data.data; // { customer, packages, cable_type }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("Setsub cable verify error:", err.response?.data || err.message);
    throw new ApiError(400, extractErrorMessage(err.response?.data) || "Could not verify that smartcard number. Check it and try again.");
  }
}

// Confirmed live (2026-08-11): this endpoint's response does NOT match the
// collection's documented shape ({status, message, data: [...]}) — it's
// double-wrapped, `data` itself being a raw VTpass-style payload
// ({response_description, content: {variations: [...]}}), most likely
// because Setsub proxies a different backend internally for this one
// endpoint. Every other endpoint in this file matches its documented shape
// exactly; this is the one confirmed exception.
export async function setsubCablePrices(cable_type) {
  try {
    const res = await request("get", "/services/cable/prices", { params: { cable_type } });
    return res.data?.data?.content?.variations || [];
  } catch (err) {
    console.error("Setsub cable prices error:", err.response?.data || err.message);
    throw new ApiError(502, "Could not load bouquets. Try again.");
  }
}

export async function setsubBuyCable({ cable_type, card_no, package: pkg, requestId }) {
  try {
    const res = await request("post", "/services/cable", {
      data: { cable_type, card_no, package: pkg, request_id: requestId, transaction_pin: env.setsubTransactionPin },
    });
    return assertSuccess(res.data, "Cable subscription");
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("Setsub cable purchase error:", err.response?.data || err.message);
    throw new ApiError(502, extractErrorMessage(err.response?.data) || "Could not complete delivery. No charge made.");
  }
}

export async function setsubWaecPackages() {
  try {
    const res = await request("get", "/services/waec");
    return res.data?.data || [];
  } catch (err) {
    console.error("Setsub WAEC packages error:", err.response?.data || err.message);
    throw new ApiError(502, "Could not load WAEC packages. Try again.");
  }
}

export async function setsubJambPackages() {
  try {
    const res = await request("get", "/services/jamb");
    return res.data?.data || [];
  } catch (err) {
    console.error("Setsub JAMB packages error:", err.response?.data || err.message);
    throw new ApiError(502, "Could not load JAMB packages. Try again.");
  }
}

// Shared by both WAEC and JAMB — same endpoint shape (`exam_type` + `package`
// determines the path AND the body). Unlike VTpass, JAMB here does NOT take
// a candidate Profile ID — Setsub's JAMB purchase is a generic e-PIN, not
// bound to a verified profile (see routes/vtu.js's exam route for how this
// simplifies that flow).
export async function setsubBuyExamPin({ exam_type, package: pkg, requestId }) {
  try {
    const res = await request("post", `/services/${exam_type}`, {
      data: { exam_type, package: pkg, request_id: requestId, transaction_pin: env.setsubTransactionPin },
    });
    return assertSuccess(res.data, "Result checker pin");
  } catch (err) {
    if (err instanceof ApiError) throw err;
    console.error("Setsub exam pin error:", err.response?.data || err.message);
    throw new ApiError(502, extractErrorMessage(err.response?.data) || "Could not complete delivery. No charge made.");
  }
}

// No by-id/by-reference GET exists in Setsub's API (confirmed against the
// full collection) — GET /user/transactions is the only way to check a
// purchase's current status after the fact. Matched by `request_id`, NOT
// Setsub's own generated `reference` — confirmed live (2026-08-11) that the
// sandbox purchase response doesn't actually include `reference` at all
// (despite the collection's documented example showing one), so there'd be
// nothing to capture and store at purchase time. `request_id` is FanFi's own
// value (the transaction's `ref`, already on hand), and IS echoed back
// verbatim in each transaction-list row, so nothing extra needs saving.
// Used by jobs/reconcileVtu.js for anything still "processing".
export async function setsubFindTransaction(requestId) {
  try {
    const res = await request("get", "/user/transactions");
    const list = res.data?.data || [];
    return list.find((t) => t.request_id === requestId) || null;
  } catch (err) {
    console.error("Setsub transactions list error:", err.response?.data || err.message);
    throw new ApiError(502, "Could not check delivery status. Try again shortly.");
  }
}
