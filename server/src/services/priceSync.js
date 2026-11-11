import { ProductPrice } from "../models/ProductPrice.js";
import { SystemLog } from "../models/SystemLog.js";
import { AppSettings } from "../models/AppSettings.js";
import { getSettings } from "./settings.js";
import { maskawasubDataPlans, MASKAWASUB_NETWORK } from "./maskawasub.js";
import { setsubDataPlans, setsubAirtimeDiscounts, setsubUtilityDiscounts } from "./setsub.js";
import { fetchLiveVariations, fetchBroadbandVariations, CABLE_MARKUP, stripPriceFromLabel } from "./setsubPricing.js";
import { ruleSellingPrice, tidyPrice } from "./pricingRules.js";
import { resolveAdminAlertEmail, sendPriceSyncSummary } from "./email.js";

// Keeps the ProductPrice catalog in step with Maskawasub and Setsub without
// an admin having to notice provider changes. Run hourly by
// jobs/syncPrices.js and on demand from the admin Pricing Catalog.
//
// Data + broadband ("rule" mode): every plan follows its margin rule
// (services/pricingRules.js) — new plans are added, cost changes applied and
// the selling price recomputed, plans the provider dropped are hidden (and
// brought back if they return). Locked plans keep their hand-set price
// unless it would sell at a loss.
//
// Cable, exam, airtime, electricity ("guard" mode): their margins aren't
// rule-based, so the sync only protects against losses — a cost rise is
// applied at once (raising the price if it would otherwise sell below
// cost), while any cost DROP waits in pendingCost for an admin. Setsub has
// reported implausible drops here before (DStv Compact N19,000 -> N7,900).
//
// Anything a provider fails to return is skipped for that run, never read
// as "everything was removed".

const EPS = 0.009;
let running = false;

function emptySummary() {
  return { added: [], removed: [], reactivated: [], costChanged: [], repriced: [], held: [], lossPrevented: [], errors: [] };
}

const naira = (n) => `N${Number(n).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

async function reconcileRulePlans({ category, serviceID, live, autoPricing, now, summary, writes, allowEmpty }) {
  const stored = await ProductPrice.find({ category, serviceID }).lean();
  const byKey = new Map(stored.map((r) => [r.key, r]));
  const name = `${category} ${serviceID.toUpperCase()}`;

  for (const plan of live) {
    const row = byKey.get(plan.key);
    if (!row) {
      const rule = ruleSellingPrice(autoPricing, category, serviceID, plan.label, plan.cost);
      const sellingPrice = rule?.price ?? plan.cost;
      writes.push({ updateOne: { filter: { serviceID, key: plan.key }, upsert: true, update: { $setOnInsert: {
        category, serviceID, key: plan.key, label: plan.label, buyingPrice: plan.cost, sellingPrice, apiPrice: plan.cost,
        active: true, lastSyncedAt: now,
      } } } });
      summary.added.push(`${name}: ${plan.label} - cost ${naira(plan.cost)}, sells ${naira(sellingPrice)}`);
      continue;
    }

    const set = {};
    if (row.autoDeactivated) {
      Object.assign(set, { active: true, autoDeactivated: false });
      summary.reactivated.push(`${name}: ${row.label}`);
    }

    let cost = row.buyingPrice;
    if (Math.abs(plan.cost - row.buyingPrice) > EPS) {
      const dropPct = ((row.buyingPrice - plan.cost) / row.buyingPrice) * 100;
      if (dropPct > (autoPricing.holdDropPercent ?? 30)) {
        if (row.pendingCost !== plan.cost) {
          set.pendingCost = plan.cost;
          summary.held.push(`${name}: ${row.label} - cost ${naira(row.buyingPrice)} -> ${naira(plan.cost)} (${dropPct.toFixed(0)}% drop, needs approval)`);
        }
      } else {
        cost = plan.cost;
        const apiMargin = Math.max(0, (row.apiPrice ?? row.buyingPrice) - row.buyingPrice);
        Object.assign(set, { buyingPrice: cost, apiPrice: cost + apiMargin, pendingCost: null });
        summary.costChanged.push(`${name}: ${row.label} - cost ${naira(row.buyingPrice)} -> ${naira(cost)}`);
      }
    } else if (row.pendingCost != null) {
      set.pendingCost = null; // provider went back to the price we already have
    }

    const rule = ruleSellingPrice(autoPricing, category, serviceID, row.label, cost);
    let target = row.priceLocked ? row.sellingPrice : (rule?.price ?? row.sellingPrice);
    if (target < cost + EPS) {
      target = rule?.price ?? tidyPrice(cost + (autoPricing.minProfit || 0));
      summary.lossPrevented.push(`${name}: ${row.label} - was selling at or below cost ${naira(cost)}, now ${naira(target)}${row.priceLocked ? " (locked plan)" : ""}`);
    }
    if (Math.abs(target - row.sellingPrice) > EPS) {
      set.sellingPrice = target;
      summary.repriced.push(`${name}: ${row.label} - ${naira(row.sellingPrice)} -> ${naira(target)}`);
    }
    if ((set.apiPrice ?? row.apiPrice ?? row.buyingPrice) < cost - EPS) set.apiPrice = cost;

    if (Object.keys(set).length) {
      set.lastSyncedAt = now;
      writes.push({ updateOne: { filter: { _id: row._id }, update: { $set: set } } });
    }
  }

  // An empty live list is only trusted where it's genuinely possible (a
  // network with no broadband) — for SIM data it almost certainly means the
  // provider call half-failed, so nothing is hidden on its strength.
  if (live.length === 0 && !allowEmpty) return;
  const liveKeys = new Set(live.map((p) => p.key));
  for (const row of stored) {
    if (liveKeys.has(row.key) || !row.active || row.manual) continue;
    writes.push({ updateOne: { filter: { _id: row._id }, update: { $set: { active: false, autoDeactivated: true, lastSyncedAt: now } } } });
    summary.removed.push(`${name}: ${row.label}`);
  }
}

async function reconcileGuardPlans({ category, serviceID, live, autoPricing, now, summary, writes }) {
  const stored = await ProductPrice.find({ category, serviceID }).lean();
  const byKey = new Map(stored.map((r) => [r.key, r]));
  const name = `${category} ${serviceID.toUpperCase()}`;
  const safePrice = (cost) => (category === "cable" ? cost + CABLE_MARKUP : tidyPrice(cost + (autoPricing.minProfit || 0)));

  for (const plan of live) {
    const row = byKey.get(plan.key);
    if (!row) {
      const label = category === "cable" ? stripPriceFromLabel(plan.label) : plan.label;
      const sellingPrice = safePrice(plan.cost);
      writes.push({ updateOne: { filter: { serviceID, key: plan.key }, upsert: true, update: { $setOnInsert: {
        category, serviceID, key: plan.key, label, buyingPrice: plan.cost, sellingPrice, apiPrice: plan.cost,
        active: true, lastSyncedAt: now,
      } } } });
      summary.added.push(`${name}: ${label} - cost ${naira(plan.cost)}, sells ${naira(sellingPrice)}`);
      continue;
    }

    const set = {};
    if (row.autoDeactivated) {
      Object.assign(set, { active: true, autoDeactivated: false });
      summary.reactivated.push(`${name}: ${row.label}`);
    }
    if (plan.cost > row.buyingPrice + EPS) {
      Object.assign(set, { buyingPrice: plan.cost, pendingCost: null });
      summary.costChanged.push(`${name}: ${row.label} - cost ${naira(row.buyingPrice)} -> ${naira(plan.cost)}`);
      if ((row.apiPrice ?? row.buyingPrice) < plan.cost) set.apiPrice = plan.cost;
      if (row.sellingPrice < plan.cost + EPS) {
        set.sellingPrice = safePrice(plan.cost);
        summary.lossPrevented.push(`${name}: ${row.label} - cost rose to ${naira(plan.cost)}, price ${naira(row.sellingPrice)} -> ${naira(set.sellingPrice)}`);
      }
    } else if (plan.cost < row.buyingPrice - EPS) {
      if (row.pendingCost !== plan.cost) {
        set.pendingCost = plan.cost;
        summary.held.push(`${name}: ${row.label} - provider now lists ${naira(plan.cost)} (was ${naira(row.buyingPrice)}), needs approval`);
      }
    } else if (row.pendingCost != null) {
      set.pendingCost = null;
    }
    if (Object.keys(set).length) {
      set.lastSyncedAt = now;
      writes.push({ updateOne: { filter: { _id: row._id }, update: { $set: set } } });
    }
  }

  const liveKeys = new Set(live.map((p) => p.key));
  if (live.length === 0) return;
  for (const row of stored) {
    if (liveKeys.has(row.key) || !row.active || row.manual) continue;
    writes.push({ updateOne: { filter: { _id: row._id }, update: { $set: { active: false, autoDeactivated: true, lastSyncedAt: now } } } });
    summary.removed.push(`${name}: ${row.label}`);
  }
}

// Airtime and electricity are "% of face value" rates, not plans.
async function reconcileRate({ category, serviceID, livePct, now, summary, writes }) {
  const row = await ProductPrice.findOne({ category, serviceID, key: serviceID }).lean();
  if (!row || !Number.isFinite(livePct)) return;
  const name = category === "airtime" ? `airtime ${serviceID.toUpperCase()}` : "electricity";
  const set = {};
  if (livePct > row.buyingPrice + EPS) {
    Object.assign(set, { buyingPrice: livePct, pendingCost: null });
    summary.costChanged.push(`${name}: cost ${row.buyingPrice}% -> ${livePct}% of face value`);
    if ((row.apiPrice ?? row.buyingPrice) < livePct) set.apiPrice = livePct;
    if (row.sellingPrice < livePct + EPS) {
      set.sellingPrice = Math.min(100, livePct + 1);
      summary.lossPrevented.push(`${name}: selling ${row.sellingPrice}% -> ${set.sellingPrice}%`);
    }
  } else if (livePct < row.buyingPrice - EPS) {
    if (row.pendingCost !== livePct) {
      set.pendingCost = livePct;
      summary.held.push(`${name}: provider now charges ${livePct}% (was ${row.buyingPrice}%), needs approval`);
    }
  } else if (row.pendingCost != null) {
    set.pendingCost = null;
  }
  if (Object.keys(set).length) {
    set.lastSyncedAt = now;
    writes.push({ updateOne: { filter: { _id: row._id }, update: { $set: set } } });
  }
}

async function step(summary, label, fn) {
  try {
    await fn();
  } catch (err) {
    summary.errors.push(`${label}: ${err.message}`);
  }
}

// dryRun computes the same summary without writing anything.
export async function syncPrices({ dryRun = false, trigger = "schedule" } = {}) {
  if (running) return { skipped: true, reason: "A price sync is already running." };
  running = true;
  const summary = emptySummary();
  const writes = [];
  const now = new Date();
  try {
    const settings = await getSettings();
    const autoPricing = settings.autoPricing?.toObject ? settings.autoPricing.toObject() : settings.autoPricing;

    for (const [network, networkId] of Object.entries(MASKAWASUB_NETWORK)) {
      await step(summary, `Maskawasub data ${network}`, async () => {
        const plans = await maskawasubDataPlans(networkId);
        const live = plans.map((p) => ({ key: String(p.id), label: `${p.plan} (${p.plan_type})`, cost: parseFloat(p.TopUser_price) }));
        await reconcileRulePlans({ category: "data", serviceID: network, live, autoPricing, now, summary, writes, allowEmpty: false });
      });
    }

    await step(summary, "Setsub broadband", async () => {
      // Network list from Setsub's own catalog; fetchBroadbandVariations then
      // applies the same broadband filter the customer page uses.
      const all = await setsubDataPlans();
      for (const network of Object.keys(all).filter((k) => Array.isArray(all[k]))) {
        const live = (await fetchBroadbandVariations(network)).map((v) => ({ key: v.variation_code, label: v.name, cost: parseFloat(v.variation_amount) }));
        await reconcileRulePlans({ category: "broadband", serviceID: network, live, autoPricing, now, summary, writes, allowEmpty: true });
      }
    });

    for (const [category, serviceID] of [["cable", "dstv"], ["cable", "gotv"], ["cable", "startimes"], ["exam", "waec"], ["exam", "jamb"]]) {
      await step(summary, `Setsub ${category} ${serviceID}`, async () => {
        const live = (await fetchLiveVariations(category, serviceID)).map((v) => ({ key: v.variation_code, label: v.name, cost: parseFloat(v.variation_amount) }));
        await reconcileGuardPlans({ category, serviceID, live, autoPricing, now, summary, writes });
      });
    }

    await step(summary, "Setsub airtime rates", async () => {
      for (const d of await setsubAirtimeDiscounts()) {
        await reconcileRate({ category: "airtime", serviceID: d.network, livePct: 100 - parseFloat(d.discount), now, summary, writes });
      }
    });

    await step(summary, "Setsub electricity rate", async () => {
      const elec = (await setsubUtilityDiscounts()).find((d) => d.utility === "electricity");
      if (elec) await reconcileRate({ category: "electricity", serviceID: "electricity", livePct: 100 - parseFloat(elec.discount), now, summary, writes });
    });

    if (!dryRun && writes.length) {
      // ordered:false applies every write it can; a failing one is reported
      // in the summary instead of aborting the run (and its log + email).
      try {
        await ProductPrice.bulkWrite(writes, { ordered: false });
      } catch (err) {
        const failed = err.writeErrors?.length ?? "some";
        summary.errors.push(`${failed} of ${writes.length} catalog updates failed: ${err.writeErrors?.[0]?.errmsg || err.message}`);
      }
    }

    if (!dryRun) {
      // Heartbeat for the admin panel ("Last checked ... everything matches").
      await AppSettings.updateOne({}, { $set: { priceSyncStatus: {
        lastRunAt: now, trigger, changes: writes.length, errorCount: summary.errors.length, firstError: summary.errors[0] || "",
      } } }).catch(() => {});
    }

    const changed = ["added", "removed", "reactivated", "costChanged", "repriced", "held", "lossPrevented", "errors"].some((k) => summary[k].length);
    if (!dryRun && changed) {
      const counts = Object.entries(summary).map(([k, v]) => `${k}: ${v.length}`).join(", ");
      SystemLog.create({ level: summary.errors.length ? "warn" : "info", source: "priceSync", message: `${trigger} sync - ${counts}` }).catch(() => {});
      const to = await resolveAdminAlertEmail();
      if (to) sendPriceSyncSummary(to, summary).catch((err) => console.error("Price sync email failed:", err.message));
    }
    return { dryRun, changes: writes.length, summary };
  } finally {
    running = false;
  }
}

// Applies a held cost (pendingCost) the admin approved from the catalog page.
export async function approvePendingCost(id) {
  const row = await ProductPrice.findById(id);
  if (!row || row.pendingCost == null) return null;
  const cost = row.pendingCost;
  const apiMargin = Math.max(0, (row.apiPrice ?? row.buyingPrice) - row.buyingPrice);
  row.buyingPrice = cost;
  row.apiPrice = cost + apiMargin;
  row.pendingCost = null;
  if ((row.category === "data" || row.category === "broadband") && !row.priceLocked) {
    const settings = await getSettings();
    const rule = ruleSellingPrice(settings.autoPricing, row.category, row.serviceID, row.label, cost);
    if (rule) row.sellingPrice = rule.price;
  }
  if (row.sellingPrice < cost) row.sellingPrice = cost;
  await row.save();
  return row;
}
