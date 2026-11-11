import mongoose from "mongoose";

// One row per sellable item. For "airtime" and "electricity",
// buyingPrice/sellingPrice are a percent of face value (0-100) — Setsub
// sells both below face value, and there's no fixed "plan" to key on, so
// key === serviceID (the network for airtime; the single literal
// "electricity" for electricity, since the discount is service-wide, not
// per-disco — see setsubPricing.js's getElectricityRate). For "data"/"cable",
// buyingPrice/sellingPrice are a fixed ₦ amount, and key is Setsub's
// variation_code for that specific bundle/bouquet.
const productPriceSchema = new mongoose.Schema(
  {
    category: { type: String, enum: ["airtime", "data", "cable", "exam", "electricity", "broadband"], required: true },
    serviceID: { type: String, required: true },
    key: { type: String, required: true },
    label: { type: String, default: "" },
    buyingPrice: { type: Number, required: true, min: 0 },
    sellingPrice: { type: Number, required: true, min: 0 },
    // What an approved live-API developer pays instead of sellingPrice —
    // a wholesale-ish rate so they have real margin to resell to their own
    // users. Defaults to buyingPrice (cost, zero API margin) for any row
    // created after this field existed. NOT required — ~145 rows already
    // existed before this field was added, and requiring it would break
    // reading/re-saving them; every place that reads apiPrice falls back
    // to buyingPrice with `?? row.buyingPrice` for that reason (see
    // services/maskawasubPricing.js, services/productPricing.js).
    apiPrice: { type: Number, min: 0, default: null },
    // Hidden from customers (data-plans/cable-plans listings) and rejected
    // at purchase time when false — lets an admin pull a specific plan
    // without losing its pricing history.
    active: { type: Boolean, default: true },
    // --- Auto-pricing (services/autoPricing.js, jobs/syncPrices.js) ---
    // Admin set this plan's price by hand: the hourly sync updates its cost
    // but leaves sellingPrice alone, unless that would mean selling at a loss.
    priceLocked: { type: Boolean, default: false },
    // A provider cost drop too large to trust automatically (or any cable /
    // exam drop), waiting for an admin to approve it from the Pricing Catalog.
    pendingCost: { type: Number, default: null },
    // Hidden by the sync because the provider stopped listing it — brought
    // back automatically if it reappears. Admin-hidden plans stay hidden.
    autoDeactivated: { type: Boolean, default: false },
    // Added by hand from the admin page, so the sync never hides it for
    // being missing from the provider's live list.
    manual: { type: Boolean, default: false },
    lastSyncedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

productPriceSchema.index({ serviceID: 1, key: 1 }, { unique: true });

export const ProductPrice = mongoose.model("ProductPrice", productPriceSchema);
