import mongoose from "mongoose";

// One unified collection for every "saved recipient" type rather than 3
// separate models — a discriminator field (`type`) plus a handful of
// optional per-type value fields is simpler than 3 near-identical schemas +
// 3 near-identical route files for what's fundamentally the same concept:
// a nickname pointing at some numbers. "phone" covers both airtime AND data
// (OPay/PalmPay-style — a saved number is reusable for either purchase type,
// since both just need network + phone).
const beneficiarySchema = new mongoose.Schema(
  {
    uid: { type: String, required: true, index: true },
    type: { type: String, enum: ["phone", "electricity", "cable", "transfer"], required: true },
    label: { type: String, required: true, trim: true },

    // type: "phone" (airtime + data)
    network: { type: String, default: null },
    phone: { type: String, default: null },

    // type: "electricity" | "cable"
    provider: { type: String, default: null },
    meterNumber: { type: String, default: null },
    meterType: { type: String, default: null }, // electricity only
    smartCardNumber: { type: String, default: null },

    // type: "transfer" (FanFi-to-FanFi only, identified by account number)
    accountNumber: { type: String, default: null },
    accountName: { type: String, default: null },
  },
  { timestamps: true }
);

beneficiarySchema.index({ uid: 1, type: 1, createdAt: -1 });

export const Beneficiary = mongoose.model("Beneficiary", beneficiarySchema);
