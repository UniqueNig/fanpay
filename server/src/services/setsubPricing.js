import { ProductPrice } from "../models/ProductPrice.js";
import { ApiError } from "../middleware/errorHandler.js";
import { setsubCablePrices, setsubWaecPackages, setsubJambPackages, setsubUtilityDiscounts, setsubDataPlans } from "./setsub.js";
import { seedSellingPrice } from "./pricingRules.js";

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
  const sellingPrice =
    category === "cable" ? liveAmount + CABLE_MARKUP
    : category === "broadband" ? await seedSellingPrice(category, serviceID, label, liveAmount)
    : liveAmount;
  const cleanLabel = category === "cable" ? stripPriceFromLabel(label) : label;
  return ProductPrice.create({
    category, serviceID, key: variationCode, label: cleanLabel,
    buyingPrice: liveAmount, sellingPrice, apiPrice: liveAmount,
  });
}

export async function fetchLiveVariations(category, serviceID) {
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
      priceLocked: !!stored.priceLocked,
      pendingCost: stored.pendingCost ?? null,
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

// Broadband (Mifi/router data plans, plus GLO's "Campus Booster" data promo
// — see below) is its own ProductPrice category, not folded into "data" —
// Setsub's /services/data is a genuinely separate catalog from
// Maskawasub's, which is what routes/vtu.js's existing /data-plans still
// uses for regular SIM data.
//
// Matched by Setsub's own `category` field where available — confirmed live
// against PRODUCTION Setsub (2026-08-26, via the deployed backend, not the
// sandbox this was originally built and tested against) that every plan
// carries a `category` ("broadband", "awoof", "gifting", "corporate_gifting",
// "talk_more") and that's the authoritative signal, not `dataType` (absent
// on production entries entirely) or a name-keyword guess. Switching to it
// surfaced a real gap in what had shipped: MTN has 8 real "broadband"
// category plans in production, but the old dataType/name-regex filter only
// ever caught 2 of them (the two with "ODU" in the name) — plans like "30GB
// Monthly Broadband" don't contain any of mifi/router/odu, so they were
// silently invisible to customers. Airtel's 5 real broadband plans all
// happen to contain a matching keyword, so Airtel was actually fine either
// way. GLO/9mobile confirmed to have zero "broadband" category plans — not
// a bug, genuinely nothing there.
//
// The name-keyword and dataType checks are kept as a fallback (OR, not a
// replacement) purely for sandbox, whose schema doesn't expose `category` —
// this keeps local sandbox purchase testing working without depending on
// production access.
//
// Campus Booster (the plans the user found on GLO's live catalog,
// 2026-08-26) is `category: "awoof"` — a GLO data promo, not broadband
// hardware at all, which is exactly why no broadband-only search ever found
// it. Matched by name explicitly since it doesn't share broadband's
// category and there's no other category-based signal to key off; reuses
// this same "broadband" ProductPrice bucket and purchase pipeline rather
// than standing up a parallel one for 5 plans.
//
// Uses developer_price over price when they differ — confirmed live that
// some plans (2 of Airtel's 6 real ones) have a lower developer_price (the
// actual reseller/API-client cost), which `price` alone would have
// overpriced FanFi's own cost basis on.
export async function fetchBroadbandVariations(network) {
  const allPlans = await setsubDataPlans();
  return (allPlans[network] || [])
    .filter((p) =>
      p.category === "broadband" ||
      p.dataType === "BROADBAND GIFTING" ||
      /mifi|router|odu/i.test(p.name) ||
      /^campus booster/i.test(p.name)
    )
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
      priceLocked: !!stored.priceLocked,
      pendingCost: stored.pendingCost ?? null,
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
