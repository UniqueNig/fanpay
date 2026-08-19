import { DeveloperAccount } from "../models/DeveloperAccount.js";
import { ApiKey } from "../models/ApiKey.js";

// A user gets the same wholesale-ish apiPrice on their REGULAR dashboard
// purchases too, not just via /api/v1/* — the premise is they're now
// reselling to their own users, so they need real margin everywhere they
// buy, not only through the API. Requires BOTH an approved DeveloperAccount
// AND at least one active live ApiKey — status alone isn't enough, since
// that would discount a developer's personal purchases the instant an admin
// approves their account, even before they've generated or used a live key.
// Stops the moment the account is un-approved or every live key is revoked.
export async function isApprovedApiDeveloper(uid) {
  const developer = await DeveloperAccount.findOne({ uid, status: "approved" }).select("_id").lean();
  if (!developer) return false;
  const liveKey = await ApiKey.exists({ developerAccountId: developer._id, environment: "live", status: "active" });
  return !!liveKey;
}

// `priced` is any object with buyingPrice/sellingPrice/apiPrice (a
// ProductPrice document/row, or getAirtimeRate's plain object) — returns
// whichever price this specific uid should actually be charged.
export async function resolveEffectivePrice(uid, priced) {
  const isApiDev = await isApprovedApiDeveloper(uid);
  return isApiDev ? (priced.apiPrice ?? priced.buyingPrice) : priced.sellingPrice;
}
