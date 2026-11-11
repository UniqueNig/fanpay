import { getSettings } from "./settings.js";

// Rule-based selling prices for data and broadband plans (settings in
// AppSettings.autoPricing, edited from the admin Pricing Catalog). Kept free
// of provider imports so maskawasubPricing.js / setsubPricing.js can use it
// when seeding a new plan, and services/priceSync.js when re-pricing.

// Data plan labels are stored as "<size> (<plan type>)", e.g. "1.0GB (SME)".
// Anything without that shape (broadband names) has no plan type.
// Maskawasub numbers some variants ("CORPORATE GIFTING 2", "SME2"): those
// follow the same rule as the base type.
export function planTypeOf(label) {
  const match = /\(([^)]+)\)\s*$/.exec(label || "");
  return match ? match[1].trim().toUpperCase().replace(/\s*\d+$/, "") : "*";
}

// Customers see N305, never N302.85: nearest N5 under N1,000, N10 under
// N10,000, N50 above. Always rounds UP so tidying never eats the margin.
export function tidyPrice(n) {
  const step = n < 1000 ? 5 : n < 10000 ? 10 : 50;
  return Math.ceil((n - 1e-9) / step) * step;
}

// Most specific rule wins: this network + this plan type, then any network
// with this plan type, then this network's catch-all, then the category's.
export function findRule(rules, category, network, planType) {
  const inCategory = (rules || []).filter((r) => r.category === category);
  const net = String(network || "").toLowerCase();
  const type = String(planType || "*").toUpperCase();
  const is = (r, n, t) => r.network.toLowerCase() === n && r.planType.toUpperCase() === t;
  return (
    inCategory.find((r) => is(r, net, type)) ||
    inCategory.find((r) => is(r, "*", type)) ||
    inCategory.find((r) => is(r, net, "*")) ||
    inCategory.find((r) => is(r, "*", "*")) ||
    null
  );
}

// { price, percent } for a plan costing `cost`, or null when auto-pricing is
// off or no rule covers it (the caller then keeps whatever price it had).
export function ruleSellingPrice(autoPricing, category, network, label, cost) {
  if (!autoPricing?.enabled) return null;
  const rule = findRule(autoPricing.rules, category, network, planTypeOf(label));
  if (!rule) return null;
  const withMargin = Math.max(cost * (1 + rule.percent / 100), cost + (autoPricing.minProfit || 0));
  return { price: tidyPrice(withMargin), percent: rule.percent };
}

// Selling price for a plan seen for the first time, so a brand-new plan is
// never sold at cost in the window before the next hourly sync.
export async function seedSellingPrice(category, network, label, cost) {
  const settings = await getSettings();
  return ruleSellingPrice(settings.autoPricing, category, network, label, cost)?.price ?? cost;
}
