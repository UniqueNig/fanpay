import { ProductPrice } from "../models/ProductPrice.js";
import { ApiError } from "../middleware/errorHandler.js";
import { setsubCablePrices, setsubWaecPackages, setsubJambPackages, setsubUtilityDiscounts, setsubDataPlans } from "./setsub.js";

// Cable/exam (WAEC/JAMB) equivalent of services/productPricing.js, which was
// built entirely around VTpass's live-variations model — same job
// (authoritative, tamper-proof pricing for purchase routes; a catalog view
// for the admin pricing page), same ProductPrice-backed storage, just
// sourced from Setsub instead (2026-08-11 migration). `serviceID` is
// Setsub's own slug ("dstv"/"gotv"/"startimes" for cable, "waec"/"jamb" for
// exam) — the SAME slugs VTpass happened to use for cable, and Setsub's
// bouquet variation_codes ("dstv-padi" etc) are confirmed identical too
// (industry-standard VTU codes, not provider-specific) — so any ProductPrice
// row an admin already priced under VTpass keeps working unchanged; a
// genuinely new plan just seeds fresh at Setsub's live price, same as any
// other provider swap.

async function backfillApiPrice(row) {
  if (row.apiPrice == null) {
    row.apiPrice = row.buyingPrice;
    await row.save();
  }
  return row;
}

// Setsub bakes its own price straight into the plan name ("GOtv Max
// N8,500", "Nova (Dish) - 2100 Naira - 1 Month") — harmless on its own, but
// once cable carries a margin (CABLE_MARKUP below) the name's baked-in
// number and the real sellingPrice next to it necessarily disagree by
// exactly that margin forever, which reads to a customer as two
// conflicting prices on the same row (flagged live, 2026-08-19). Strips
// both known shapes: a trailing "N<amount>" (DSTV/GOtv) and a mid-string
// "<amount> Naira" (StarTimes), leaving the rest of the name — including
// meaningful duration text like "- 1 Month" — intact. Cable-only: WAEC/JAMB
// package names never carry a price at all, nothing to strip there.
export function stripPriceFromLabel(label) {
  if (!label) return label;
  const cleaned = label
    .replace(/\s*-?\s*N[\d,]+(\.\d+)?\s*$/i, "")
    .replace(/\s*[\d,]+(\.\d+)?\s*Naira\s*/gi, " ")
    .replace(/\s*-\s*-\s*/g, " - ")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s-]+|[\s-]+$/g, "")
    .trim();
  return cleaned || label; // never hand back an empty name
}

// Cable's default margin — a flat ₦20 over Setsub's own price, added the
// moment a plan is FIRST seeded (never touched again after that; an admin
// can still override sellingPrice per plan from the Pricing Catalog page
// same as always). Exam (WAEC/JAMB) keeps selling at cost until an admin
// sets a margin — this constant is deliberately cable-only, not applied via
// the shared getOrSyncPlanPrice's `category` param for exam rows.
export const CABLE_MARKUP = 20;

async function getOrSyncPlanPrice(category, serviceID, variationCode, label, liveAmount) {
  const existing = await ProductPrice.findOne({ serviceID, key: variationCode });
  if (existing) return backfillApiPrice(existing);
  const sellingPrice = category === "cable" ? liveAmount + CABLE_MARKUP : liveAmount;
  const cleanLabel = category === "cable" ? stripPriceFromLabel(label) : label;
  return ProductPrice.create({
    category, serviceID, key: variationCode, label: cleanLabel,
    buyingPrice: liveAmount, sellingPrice, apiPrice: liveAmount,
  });
}

async function fetchLiveVariations(category, serviceID) {
  if (category === "cable") return setsubCablePrices(serviceID);
  if (category === "exam") return serviceID === "waec" ? setsubWaecPackages() : setsubJambPackages();
  throw new Error(`Unknown Setsub pricing category: ${category}`);
}

// Authoritative price for a single plan purchase — never trusts a
// client-supplied amount. Checks the stored catalog first; falls back to a
// live Setsub lookup (and seeds the catalog for next time) if this exact
// plan has never been touched before. Used by the cable-branch of /bill and
// by /exam in routes/vtu.js.
export async function resolveSetsubPlanPrice(category, serviceID, variationCode) {
  const existing = await ProductPrice.findOne({ serviceID, key: variationCode });
  if (existing) {
    if (!existing.active) throw new ApiError(400, "This plan is currently unavailable.");
    return backfillApiPrice(existing);
  }

  const live = await fetchLiveVariations(category, serviceID);
  const match = live.find((v) => v.variation_code === variationCode);
  if (!match) throw new ApiError(400, "Unknown or unavailable plan. Please pick again.");

  return getOrSyncPlanPrice(category, serviceID, variationCode, match.name, parseFloat(match.variation_amount));
}

// For the admin catalog page — merges Setsub's live plan list with stored
// pricing, seeding anything never touched before. Returns both the live
// Setsub price and the stored (possibly admin-overridden) price side by
// side so drift is visible rather than silently overwritten.
//
// `label` here is `stored.label` — deliberately NOT `v.name` (Setsub's raw
// live name). Using the live name would re-introduce Setsub's own baked-in
// price on every single fetch regardless of what's actually stored,
// silently undoing stripPriceFromLabel's whole point the moment this ran
// again — customers (and the admin catalog page, which shares this
// function) need to see the name FanFi actually uses, not Setsub's.
export async function listSetsubCatalog(category, serviceID) {
  const live = await fetchLiveVariations(category, serviceID);
  const rows = [];
  for (const v of live) {
    const liveAmount = parseFloat(v.variation_amount);
    const stored = await getOrSyncPlanPrice(category, serviceID, v.variation_code, v.name, liveAmount);
    rows.push({
      id: stored._id,
      serviceID,
      variationCode: v.variation_code,
      label: stored.label,
      liveSetsubPrice: liveAmount,
      buyingPrice: stored.buyingPrice,
      sellingPrice: stored.sellingPrice,
      apiPrice: stored.apiPrice ?? stored.buyingPrice,
      active: stored.active,
    });
  }
  return rows;
}

// Electricity has no fixed "plan" the way cable/exam do — a customer types
// any face value, so there's nothing to catalog per-provider. Same "% of
// face value" model as getAirtimeRate (maskawasubPricing.js), one shared
// rate across every disco, seeded from Setsub's own confirmed 1% reseller
// discount (2026-08-21) instead of the flat-fee-on-face-value model this
// service used before — that model silently assumed Setsub charged FanFi
// exactly face value, which turned out to be wrong (a real ₦1,000
// electricity purchase only debited Setsub's wallet ₦990). Seeds at cost
// (zero margin) the first time, same as airtime — an admin sets the real
// margin afterward from the Pricing Catalog page.
export async function getElectricityRate() {
  const existing = await ProductPrice.findOne({ category: "electricity", serviceID: "electricity", key: "electricity" });
  if (existing) return backfillApiPrice(existing);

  const discounts = await setsubUtilityDiscounts();
  const match = discounts.find((d) => d.utility === "electricity");
  const percent = match ? 100 - parseFloat(match.discount) : 100;
  return ProductPrice.create({
    category: "electricity", serviceID: "electricity", key: "electricity", label: "Electricity",
    buyingPrice: percent, sellingPrice: percent, apiPrice: percent,
  });
}

// Broadband (Mifi/router data plans) is its own ProductPrice category, not
// folded into "data" — Setsub's /services/data is a genuinely separate
// catalog from Maskawasub's, which is what routes/vtu.js's existing
// /data-plans still uses for regular SIM data.
//
// Matched by NAME keyword, not `dataType` — that field turned out to be
// unreliable across networks (confirmed live, 2026-08-21): MTN's real
// broadband plans use dataType "BROADBAND GIFTING", but Airtel's real
// MIFI/ROUTER/ODU plans are scattered across "AWOOF GIFTING" and "DIRECT
// GIFTING" instead — the original dataType-only filter silently missed all
// 6 of them. GLO's "Campus Booster" plans the user separately reported are
// still not present anywhere in this endpoint's GLO response under any
// dataType or name pattern (all 41 GLO plans checked directly) — genuinely
// unconfirmed where those come from, unlike MTN/Airtel here.
//
// Uses developer_price over price when they differ — confirmed live that 2
// of Airtel's 6 real plans have a lower developer_price (the actual
// reseller/API-client cost), which `price` alone would have overpriced
// FanFi's own cost basis on. MTN's 12 plans have price === developer_price
// on all of them, so this is a no-op there, not a change to what already shipped.
async function fetchBroadbandVariations(network) {
  const allPlans = await setsubDataPlans();
  return (allPlans[network] || [])
    // OR, not a replacement — MTN's dataType is reliable ("BROADBAND
    // GIFTING" catches plans like "260GB FUP Monthly Unlimited" whose name
    // alone wouldn't match any keyword below), but Airtel's isn't (its real
    // plans are scattered across "AWOOF GIFTING"/"DIRECT GIFTING"), so both
    // checks are needed together to catch everything on every network.
    .filter((p) => p.dataType === "BROADBAND GIFTING" || /mifi|router|odu/i.test(p.name))
    .map((p) => ({ variation_code: String(p.id), name: p.name, variation_amount: p.developer_price ?? p.price }));
}

export async function listSetsubBroadbandCatalog(network) {
  const live = await fetchBroadbandVariations(network);
  const rows = [];
  for (const v of live) {
    const liveAmount = parseFloat(v.variation_amount);
    const stored = await getOrSyncPlanPrice("broadband", network, v.variation_code, v.name, liveAmount);
    rows.push({
      id: stored._id,
      serviceID: network,
      variationCode: v.variation_code,
      label: stored.label,
      liveSetsubPrice: liveAmount,
      buyingPrice: stored.buyingPrice,
      sellingPrice: stored.sellingPrice,
      apiPrice: stored.apiPrice ?? stored.buyingPrice,
      active: stored.active,
    });
  }
  return rows;
}

export async function resolveBroadbandPlanPrice(network, variationCode) {
  const existing = await ProductPrice.findOne({ category: "broadband", serviceID: network, key: variationCode });
  if (existing) {
    if (!existing.active) throw new ApiError(400, "This plan is currently unavailable.");
    return backfillApiPrice(existing);
  }

  const live = await fetchBroadbandVariations(network);
  const match = live.find((v) => v.variation_code === variationCode);
  if (!match) throw new ApiError(400, "Unknown or unavailable plan. Please pick again.");

  return getOrSyncPlanPrice("broadband", network, variationCode, match.name, parseFloat(match.variation_amount));
}
