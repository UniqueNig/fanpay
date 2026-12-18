import axios from "axios";
import { env } from "../config/env.js";
import { ApiError } from "../middleware/errorHandler.js";

// TopUpHubb — used only for betting wallet funding. Docs:
// https://www.topuphubb.com/api-docs. One base URL for everything: GET with
// ?endpoint=..., POST with a JSON body carrying "endpoint". Auth is a static
// Bearer API key. Success responses carry status: "success"; anything else
// (or a 4xx/5xx) is a failure.
//
// TopUpHubb documents no way to look a past order up again, so a purchase
// whose outcome we never heard (timeout, dropped connection, 5xx, or a 409
// "this request_id was already processed") may well have funded the
// customer. Those errors are marked `mayHaveReceived` — routes/vtu.js then
// holds the transaction as "processing" for an admin to resolve instead of
// refunding blind. Only an answer that clearly says "not done" is refunded.

export const BETTING_MIN_AMOUNT = 100;

// Company codes come live from GET ?endpoint=providers&service=betting
// (TopUpHubb changed them in Dec 2026, e.g. "biller-sporty-bet"), cached for
// an hour. That list also carries gift cards, game top-ups and agent/company
// wallets, which aren't customer betting accounts, so those are filtered out.
// Popular brands are listed first; FALLBACK is used only if the live list
// can't be fetched.
const NOT_BETTING = /free fire|pubg|steam|agent|consult|limited|\bltd\b|assets|investments|zero-degree|solutions/i;
const POPULAR = ["sportybet", "bet9ja", "1xbet", "betking", "msport", "betway", "bangbet", "betpawa", "nairabet", "merrybet"];
const FALLBACK = [
  { code: "biller-sporty-bet", name: "SportyBet" },
  { code: "BET9JA", name: "Bet9ja" },
  { code: "biller-1x-bet", name: "1xBet" },
  { code: "biller-bet-king", name: "BetKing" },
  { code: "biller-m-sport", name: "MSport" },
];
const CACHE_MS = 60 * 60 * 1000;
let cache = { at: 0, list: null };

export async function listBettingCompanies() {
  if (cache.list && Date.now() - cache.at < CACHE_MS) return cache.list;
  if (!env.topuphubbApiKey) return FALLBACK;
  try {
    const res = await axios.get(env.topuphubbBaseUrl, {
      params: { endpoint: "providers", service: "betting" }, headers: headers(), timeout: 20000,
    });
    const rank = (name) => {
      const i = POPULAR.indexOf(name.toLowerCase().replace(/[^a-z0-9]/g, ""));
      return i === -1 ? POPULAR.length : i;
    };
    const list = (res.data?.providers || [])
      .filter((p) => p.code && p.name && !NOT_BETTING.test(p.name))
      .map((p) => ({ code: p.code, name: p.name }))
      .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
    if (!list.length) throw new Error("empty provider list");
    cache = { at: Date.now(), list };
    return list;
  } catch (err) {
    console.error("TopUpHubb providers error:", err.response?.status, err.response?.data || err.message);
    return cache.list || FALLBACK;
  }
}

export async function findBettingCompany(code) {
  return (await listBettingCompanies()).find((c) => c.code === code) || null;
}

function assertConfigured() {
  if (!env.topuphubbApiKey) throw new ApiError(503, "Betting is temporarily unavailable. Please try again later.");
}

function headers() {
  return { Authorization: `Bearer ${env.topuphubbApiKey}`, "Content-Type": "application/json", Accept: "application/json" };
}

// A failure TopUpHubb actually answered (wrong ID, insufficient API balance,
// validation error, rate limit) — nothing was sent, safe to refund.
function definiteFailure(message) {
  const err = new ApiError(502, "Couldn't complete the betting top-up. No charge was made.");
  err.publicMessage = message;
  return err;
}

// We don't know whether TopUpHubb processed it.
function uncertainFailure(message) {
  const err = new ApiError(502, "Your betting top-up is being confirmed.");
  err.publicMessage = message;
  err.mayHaveReceived = true;
  return err;
}

const messageOf = (data) => data?.message || data?.error || (typeof data === "string" ? data : JSON.stringify(data || {}));

// Confirms the account exists and returns the account holder's name, so the
// customer can see who they're funding before paying.
export async function topuphubbValidateBetting({ company, userId }) {
  assertConfigured();
  let res;
  try {
    res = await axios.get(env.topuphubbBaseUrl, {
      params: { endpoint: "validate_betting", betting_company: company, betting_user_id: userId },
      headers: headers(),
      timeout: 20000,
    });
  } catch (err) {
    console.error("TopUpHubb validate_betting error:", err.response?.status, err.response?.data || err.message);
    // A bad/expired API key is our configuration problem, not the customer's ID.
    if ([401, 403].includes(err.response?.status)) throw new ApiError(503, "Betting is temporarily unavailable. Please try again later.");
    if (err.response?.status >= 400 && err.response?.status < 500) {
      throw new ApiError(400, "We couldn't find that betting account. Check the user ID and try again.");
    }
    throw new ApiError(502, "Couldn't verify the betting account right now. Try again.");
  }
  if (res.data?.status !== "success") {
    console.error("TopUpHubb validate_betting rejected:", res.data);
    throw new ApiError(400, "We couldn't find that betting account. Check the user ID and try again.");
  }
  // TopUpHubb now often returns a placeholder ("Verified") instead of the
  // account holder's name — only pass a real name through.
  const name = res.data?.customer_name || res.data?.name || "";
  const customerName = name && !/^verified$/i.test(name.trim()) ? name.trim() : null;
  return { customerName, validationReference: res.data?.validation_reference || null };
}

export async function topuphubbBuyBetting({ company, userId, amount, requestId, validationReference }) {
  assertConfigured();
  let res;
  try {
    res = await axios.post(
      env.topuphubbBaseUrl,
      {
        endpoint: "buy_betting", betting_company: company, betting_user_id: userId, amount, request_id: requestId,
        // validate_betting now says requires_validation_ref: true
        ...(validationReference ? { validation_reference: validationReference } : {}),
      },
      { headers: headers(), timeout: 45000 }
    );
  } catch (err) {
    const status = err.response?.status;
    console.error("TopUpHubb buy_betting error:", status, err.response?.data || err.message);
    // No response at all, a server error, or "already processed": outcome unknown.
    if (!err.response || status >= 500 || status === 409) throw uncertainFailure(`HTTP ${status || "no response"}: ${messageOf(err.response?.data) || err.message}`);
    throw definiteFailure(`HTTP ${status}: ${messageOf(err.response?.data)}`);
  }
  if (res.data?.status !== "success") {
    console.error("TopUpHubb buy_betting rejected:", res.data);
    throw definiteFailure(messageOf(res.data));
  }
  return res.data; // { status, message, amount, order_id, reference, wallet_balance, ... }
}

// Admin Finance > API Wallet. Also shows the account's API plan, since
// TopUpHubb's docs say API access needs a paid plan to be activated.
export async function topuphubbBalance() {
  assertConfigured();
  try {
    const res = await axios.get(env.topuphubbBaseUrl, { params: { endpoint: "account" }, headers: headers(), timeout: 20000 });
    if (res.data?.status !== "success") throw new Error(messageOf(res.data));
    return { balance: Number(res.data.wallet_balance) || 0, plan: res.data.api_plan || null };
  } catch (err) {
    const e = new ApiError(502, "Couldn't fetch the TopUpHubb balance.");
    e.publicMessage = err.response ? `HTTP ${err.response.status}: ${messageOf(err.response.data)}` : err.message;
    throw e;
  }
}
