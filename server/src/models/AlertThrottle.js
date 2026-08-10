import mongoose from "mongoose";

// One doc per cooldown "key" (e.g. "purchase-failure:maskawasub") — lets
// services/purchaseAlerts.js send at most one admin email per provider per
// cooldown window, no matter how many purchases fail in that window (a
// provider outage can fail dozens of purchases in seconds; SystemLog still
// records every one, this only throttles the email).
const alertThrottleSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, index: true },
  lastSentAt: { type: Date, required: true },
});

export const AlertThrottle = mongoose.model("AlertThrottle", alertThrottleSchema);
