import mongoose from "mongoose";

// One row per attempt-tracked webhook notification — created the moment a
// developer-API purchase resolves to a final delivery status (jobs/
// reconcileVtu.js), delivered/retried by jobs/deliverWebhooks.js. Kept as
// its own collection (not folded into SystemLog) so a developer can query
// their own delivery history (routes/publicApi/developerAccounts.js).
const webhookDeliverySchema = new mongoose.Schema(
  {
    developerAccountId: { type: mongoose.Schema.Types.ObjectId, ref: "DeveloperAccount", required: true, index: true },
    reference: { type: String, required: true, index: true },
    event: { type: String, required: true },
    payload: { type: mongoose.Schema.Types.Mixed, required: true },
    url: { type: String, required: true },
    status: { type: String, enum: ["pending", "delivered", "failed", "abandoned"], default: "pending", index: true },
    attempts: { type: Number, default: 0 },
    lastAttemptAt: { type: Date, default: null },
    lastStatusCode: { type: Number, default: null },
    lastError: { type: String, default: null },
    nextAttemptAt: { type: Date, default: Date.now, index: true },
    deliveredAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export const WebhookDelivery = mongoose.model("WebhookDelivery", webhookDeliverySchema);
