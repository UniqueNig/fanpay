import crypto from "crypto";
import { WebhookDelivery } from "../models/WebhookDelivery.js";
import { DeveloperAccount } from "../models/DeveloperAccount.js";
import { ApiKey } from "../models/ApiKey.js";

// 1m, 5m, 30m, 2h, 6h — after the 5th failed attempt, give up (status
// "failed", visible in the developer's own delivery history). A developer
// polling GET /transactions/:reference during this window still gets the
// real answer regardless of webhook delivery outcome — this is a
// convenience notification, never the source of truth.
const RETRY_DELAYS_MINUTES = [1, 5, 30, 120, 360];
const MAX_ATTEMPTS = RETRY_DELAYS_MINUTES.length;

export function signPayload(secret, rawBody) {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

// Called from jobs/reconcileVtu.js once a developer-API purchase reaches a
// final delivery status. A no-op (not an error) when the developer hasn't
// configured a webhook URL — most won't, and that's a fine, normal state.
export async function queueWebhookDeliveryForTransaction(txn) {
  if (txn.meta?.source !== "developer_api") return;
  const apiKeyId = txn.meta?.apiKeyId;
  if (!apiKeyId) return;

  const apiKey = await ApiKey.findById(apiKeyId).select("developerAccountId").lean();
  if (!apiKey) return;

  const developer = await DeveloperAccount.findById(apiKey.developerAccountId).select("webhookUrl").lean();
  if (!developer?.webhookUrl) return;

  await WebhookDelivery.create({
    developerAccountId: developer._id,
    reference: txn.reference,
    event: "purchase.updated",
    payload: {
      event: "purchase.updated",
      reference: txn.reference,
      status: txn.meta?.deliveryStatus,
      amount: txn.amount,
      electricityToken: txn.meta?.electricityToken ?? undefined,
      electricityUnits: txn.meta?.electricityUnits ?? undefined,
      pin: txn.meta?.pin ?? undefined,
      timestamp: new Date().toISOString(),
    },
    url: developer.webhookUrl,
  });
}

// Sends one delivery attempt and updates its own status/schedule in place —
// shared by the cron sweep (jobs/deliverWebhooks.js) and a future "resend"
// action, if one gets added. `delivery` must be a real Mongoose document
// (not .lean()), since it's saved at the end.
export async function attemptDelivery(delivery) {
  const developer = await DeveloperAccount.findById(delivery.developerAccountId).select("webhookUrl webhookSecret").lean();
  if (!developer?.webhookUrl) {
    delivery.status = "abandoned";
    delivery.lastError = "Webhook URL was removed before this could be delivered.";
    await delivery.save();
    return;
  }

  const rawBody = JSON.stringify(delivery.payload);
  const signature = developer.webhookSecret ? signPayload(developer.webhookSecret, rawBody) : null;

  delivery.attempts += 1;
  delivery.lastAttemptAt = new Date();

  try {
    const res = await fetch(developer.webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(signature ? { "X-FanFi-Signature": signature } : {}),
      },
      body: rawBody,
      signal: AbortSignal.timeout(10_000),
    });
    delivery.lastStatusCode = res.status;
    if (!res.ok) throw new Error(`Received HTTP ${res.status}`);
    delivery.status = "delivered";
    delivery.deliveredAt = new Date();
  } catch (err) {
    delivery.lastError = err.message;
    if (delivery.attempts >= MAX_ATTEMPTS) {
      delivery.status = "failed";
    } else {
      delivery.status = "pending";
      // attempts was already incremented above, so attempt #1's delay is
      // index 0 (1 minute), not index 1 (5 minutes) — off by one otherwise.
      const delayMin = RETRY_DELAYS_MINUTES[delivery.attempts - 1] ?? RETRY_DELAYS_MINUTES[RETRY_DELAYS_MINUTES.length - 1];
      delivery.nextAttemptAt = new Date(Date.now() + delayMin * 60_000);
    }
  }

  await delivery.save();
}
