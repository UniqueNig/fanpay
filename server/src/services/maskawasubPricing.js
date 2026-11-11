import { ProductPrice } from "../models/ProductPrice.js";
import { ApiError } from "../middleware/errorHandler.js";
import { maskawasubUser, maskawasubDataPlans, resolveProviderId, MASKAWASUB_NETWORK } from "./maskawasub.js";
import { setsubAirtimeDiscounts } from "./setsub.js";
import { seedSellingPrice } from "./pricingRules.js";

// Mirrors productPricing.js's job (authoritative, tamper-proof pricing for
// purchase routes; a catalog view for the admin pricing page) but adapted to
// how Maskawasub actually works: the whole network's plan list comes back in
// one bulk /user/ fetch, already merged — there's no per-serviceID
// "variations" endpoint to query.
//
// Reuses the existing ProductPrice model rather than a new one: `serviceID`
// holds the Maskawasub network/cable key ("mtn", "DSTV", etc — including
// admin-registered extras, see ExtraVtuService/resolveProviderId in
// maskawasub.js), `key` holds the plan's own numeric id as a string (for
// airtime, which has no fixed plan, key === serviceID, same convention
// productPricing.js already uses). VTpass-era rows (serviceID like
// "mtn-data", key like a VTpass variation_code) stay in the same collection
// untouched — these functions never query by that pattern, so they're inert
// leftovers, not a conflict.

const NETWORK_LABEL = { mtn: "MTN", glo: "GLO", "9mobile": "9MOBILE", airtel: "AIRTEL" };

// Self-heals rows created before apiPrice existed (~145 of them) the first
// time they're touched again, rather than needing a separate migration —
// defaults to buyingPrice (cost, zero API margin) same as a brand-new row.
async function backfillApiPrice(row) {
  if (row.apiPrice == null) {
    row.apiPrice = row.buyingPrice;
    await row.save();
  }
  return row;
}

async function getOrSyncPrice(category, serviceID, key, label, cost) {
  const existing = await ProductPrice.findOne({ serviceID, key });
  if (existing) return backfillApiPrice(existing);
  // Data plans get their margin rule straight away (services/pricingRules.js);
  // airtime is a % rate, not a plan, and still starts at cost.
  const sellingPrice = category === "data" ? await seedSellingPrice(category, serviceID, label, cost) : cost;
  return ProductPrice.create({ category, serviceID, key, label, buyingPrice: cost, sellingPrice, apiPrice: cost });
}

// Batched version of getOrSyncPrice, for seeding an entire network/cable
// provider's plan list in ~2 round trips instead of one per plan — a
// network can have 100+ plans (confirmed: MTN alone is 112), and awaiting
// getOrSyncPrice in a loop meant the first-ever load of a network could take
// 15-30+ seconds. `entries` is [{ key, label, cost }]; returns a Map keyed
// by `key`. Uses bulkWrite upserts (not insertMany) so a concurrent request
// seeding the same network at the same time can't collide on the unique
// {serviceID, key} index.
async function batchSyncPrices(category, serviceID, entries) {
  if (entries.length === 0) return new Map();

  const keys = entries.map((e) => e.key);
  const existing = await ProductPrice.find({ serviceID, key: { $in: keys } }).lean();
  const priced = new Map(existing.map((r) => [r.key, r]));

  // Self-heal rows from before apiPrice existed, same as getOrSyncPrice —
  // .lean() results can't be .save()'d, so this is a direct bulk update
  // instead. Cheap no-op once every row's been touched once.
  const needsBackfill = existing.filter((r) => r.apiPrice == null);
  if (needsBackfill.length > 0) {
    await ProductPrice.bulkWrite(
      needsBackfill.map((r) => ({
        updateOne: { filter: { _id: r._id }, update: { $set: { apiPrice: r.buyingPrice } } },
      })),
      { ordered: false }
    );
    needsBackfill.forEach((r) => priced.set(r.key, { ...r, apiPrice: r.buyingPrice }));
  }

  const missing = entries.filter((e) => !priced.has(e.key));
  if (missing.length > 0) {
    const sellPrices = await Promise.all(missing.map((e) => seedSellingPrice(category, serviceID, e.label, e.cost)));
    await ProductPrice.bulkWrite(
      missing.map((e, i) => ({
        updateOne: {
          filter: { serviceID, key: e.key },
          update: { $setOnInsert: { category, serviceID, key: e.key, label: e.label, buyingPrice: e.cost, sellingPrice: sellPrices[i], apiPrice: e.cost } },
          upsert: true,
        },
      })),
      { ordered: false }
    );
    const created = await ProductPrice.find({ serviceID, key: { $in: missing.map((e) => e.key) } }).lean();
    created.forEach((r) => priced.set(r.key, r));
  }
  return priced;
}

// Any ProductPrice rows for this serviceID that Maskawasub's live catalog
// doesn't currently list — either a manually-added plan (the admin Pricing
// Catalog page's "add a plan" fallback, for when auto-discovery can't find
// something — e.g. any cable plan on an admin-registered extra provider,
// since Maskawasub's cable catalog has no generic by-id lookup) or a plan
// Maskawasub has since removed from its own catalog. Surfaced so nothing an
// admin already priced silently disappears from the page.
async function listManualRows(category, serviceID, seenKeys) {
  const manual = await ProductPrice.find({ category, serviceID, key: { $nin: [...seenKeys] } }).lean();
  return manual.map((m) => ({
    id: m._id, serviceID, variationCode: m.key, label: m.label, validity: null,
    liveMaskawasubPrice: null, buyingPrice: m.buyingPrice, sellingPrice: m.sellingPrice,
    apiPrice: m.apiPrice ?? m.buyingPrice, active: m.active,
    priceLocked: !!m.priceLocked, pendingCost: m.pendingCost ?? null, manual: !!m.manual,
  }));
}

// Seeds from a live provider rate the first time a network is priced —
// "sell at cost" until an admin sets a margin, same as VTpass's
// DEFAULT_AIRTIME_RATE pattern, just seeded from real data instead of a
// hardcoded 100/100. Once a ProductPrice row exists (which, for the 4 base
// networks, it already does on any live FanFi deployment), it's read from
// storage from then on — this live-seed path only ever runs again for a
// genuinely new network. Sourced from Setsub's own live discounts table
// (airtime moved off Maskawasub 2026-08-11); `discount` is a % off face
// value ("2" → FanFi pays 98%) — the same "% of face value" unit
// Maskawasub's topuppercentage.VTU used before, so rows seeded pre-migration
// keep meaning exactly what they always did. An admin-registered extra
// network has no entry in Setsub's discounts table (it only covers the 4 it
// already knows about) — falls back to 100/100 (face value, zero margin)
// same as any other unconfigured network.
export async function getAirtimeRate(networkKey) {
  const existing = await ProductPrice.findOne({ category: "airtime", serviceID: networkKey, key: networkKey });
  if (existing) {
    await backfillApiPrice(existing);
    return { buyingPrice: existing.buyingPrice, sellingPrice: existing.sellingPrice, apiPrice: existing.apiPrice };
  }

  const discounts = await setsubAirtimeDiscounts();
  const match = discounts.find((d) => d.network === networkKey);
  const percent = match ? 100 - parseFloat(match.discount) : 100;
  const row = await getOrSyncPrice("airtime", networkKey, networkKey, NETWORK_LABEL[networkKey] || networkKey, percent);
  return { buyingPrice: row.buyingPrice, sellingPrice: row.sellingPrice, apiPrice: row.apiPrice };
}

// Authoritative price for one data-plan purchase — never trusts a
// client-supplied amount. Checked against the stored catalog first; falls
// back to a live Maskawasub lookup (seeding the catalog for next time) if
// this exact plan id has never been priced before.
export async function resolveDataPlanPrice(networkKey, planId) {
  const key = String(planId);
  const existing = await ProductPrice.findOne({ serviceID: networkKey, key });
  if (existing) {
    if (!existing.active) throw new ApiError(400, "This plan is currently unavailable.");
    return backfillApiPrice(existing);
  }

  const networkId = await resolveProviderId("network", networkKey);
  const plans = await maskawasubDataPlans(networkId);
  const match = plans.find((p) => p.id === Number(planId));
  if (!match) throw new ApiError(400, "Unknown or unavailable plan. Please pick again.");

  return getOrSyncPrice("data", networkKey, key, `${match.plan} (${match.plan_type})`, parseFloat(match.TopUser_price));
}

// For the admin pricing page — merges Maskawasub's live plan list with
// stored pricing, seeding anything never touched before, plus any manually-
// added rows the live catalog doesn't list. Returns both the live
// Maskawasub price and the stored (possibly admin-overridden) price side by
// side, same as productPricing.js's listCatalog, so drift is visible rather
// than silently overwritten.
//
// Customer-facing callers pass { includeOffCatalog: false }: a stored row
// Maskawasub no longer lists can't actually be bought (the provider rejects
// it and the purchase is refunded), so customers should only ever see the
// live list. The admin page keeps seeing those rows so nothing priced
// silently disappears.
export async function listDataCatalog(networkKey, { includeOffCatalog = true } = {}) {
  const networkId = await resolveProviderId("network", networkKey);
  const plans = await maskawasubDataPlans(networkId);
  const entries = plans.map((p) => ({ key: String(p.id), label: `${p.plan} (${p.plan_type})`, cost: parseFloat(p.TopUser_price) }));
  const priced = await batchSyncPrices("data", networkKey, entries);

  const rows = plans.map((p) => {
    const stored = priced.get(String(p.id));
    return {
      id: stored._id, serviceID: networkKey, variationCode: String(p.id), label: stored.label,
      validity: p.month_validate, planType: p.plan_type, sizeLabel: p.plan,
      liveMaskawasubPrice: parseFloat(p.TopUser_price), buyingPrice: stored.buyingPrice, sellingPrice: stored.sellingPrice,
      apiPrice: stored.apiPrice ?? stored.buyingPrice, active: stored.active,
      priceLocked: !!stored.priceLocked, pendingCost: stored.pendingCost ?? null,
    };
  });
  if (includeOffCatalog) rows.push(...(await listManualRows("data", networkKey, new Set(plans.map((p) => String(p.id))))));
  return rows;
}

export { MASKAWASUB_NETWORK };
