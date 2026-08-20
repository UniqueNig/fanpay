import mongoose from "mongoose";

// Protects a developer against a network timeout where they genuinely don't
// know if their first purchase request landed — every purchase reference is
// generated server-side (services/apiPurchase.js), so a blind retry would
// otherwise create a second, separately-charged purchase. Scoped per
// developer account, not globally, so two different developers can't collide
// on the same key string. 24h TTL matches a realistic retry window, not a
// compliance requirement — old keys expiring just means "too late to dedupe
// that particular retry," never a safety issue.
const idempotencyKeySchema = new mongoose.Schema({
  developerAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "DeveloperAccount", required: true, index: true },
  key: { type: String, required: true },
  reference: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 },
});

idempotencyKeySchema.index({ developerAccountId: 1, key: 1 }, { unique: true });

export const IdempotencyKey = mongoose.model("IdempotencyKey", idempotencyKeySchema);
