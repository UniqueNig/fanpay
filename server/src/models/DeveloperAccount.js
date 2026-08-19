import mongoose from "mongoose";

// One per registered developer — separate from User, since not every wallet
// user is a developer, and a developer's own login is still their existing
// Firebase account (uid), not a new identity. See routes/publicApi/developerAccounts.js.
const developerAccountSchema = new mongoose.Schema(
  {
    uid: { type: String, required: true, unique: true, index: true },
    email: { type: String, required: true },
    companyName: { type: String, default: "" },
    // Required before a "live" key can be generated (routes/publicApi/
    // developerAccounts.js) — an admin reviewing a live-access request
    // needs to see what's actually being built against real money before
    // approving it, not just an email address.
    websiteUrl: { type: String, default: "" },
    // Sandbox keys are self-serve immediately (see requireApiKey) — only
    // live-mode keys are gated behind this, approved/suspended from the
    // admin Developer Platform page.
    status: { type: String, enum: ["pending", "approved", "suspended"], default: "pending" },
    // No separate LIVE API balance — live-mode purchases still debit the
    // developer's own User.balance directly (services/apiPurchase.js), a
    // deliberate choice to avoid a second real-money balance with no
    // funding flow of its own. Sandbox is different: it was previously
    // balance-less entirely (every sandbox call skipped the check), which
    // meant a developer could never realistically test an
    // insufficient-balance error path. ₦500,000 of pure test money,
    // decremented/credited by sandbox purchases (never touches
    // User.balance) — resettable by the developer themselves from
    // DeveloperPortal.jsx, since it's fake money with no real funding
    // source to run out of.
    sandboxBalance: { type: Number, default: 500_000 },
    webhookUrl: { type: String, default: null },
    webhookSecret: { type: String, default: null },
  },
  { timestamps: true }
);

export const DeveloperAccount = mongoose.model("DeveloperAccount", developerAccountSchema);
