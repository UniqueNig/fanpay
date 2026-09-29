import { firebaseMessaging } from "../config/firebaseAdmin.js";
import { User } from "../models/User.js";

// Every registered device is subscribed to this FCM topic, so an admin
// broadcast is one send to Google rather than a fan-out over every user.
const BROADCAST_TOPIC = "all-users";
const MAX_TOKENS_PER_USER = 10;

// Android notification channels — created on the device by
// src/components/PushNotifications.jsx; the ids must match.
export const CHANNELS = { transactions: "transactions", announcements: "announcements" };

// FCM error codes meaning the token will never work again (app uninstalled,
// data cleared, token rotated) — safe to delete rather than retry.
const DEAD_TOKEN_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

const naira = (n) =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(n);

// FCM data payloads must be flat string→string maps.
function stringifyData(data = {}) {
  const out = {};
  for (const [k, v] of Object.entries(data)) if (v != null) out[k] = String(v);
  return out;
}

function buildMessage({ title, body, data, channel = CHANNELS.announcements }) {
  return {
    notification: { title, body },
    data: stringifyData(data),
    android: {
      priority: "high",
      notification: { channelId: channel, icon: "ic_stat_notify", color: "#6E64A6" },
    },
  };
}

export async function registerPushToken(uid, token) {
  // Pull-then-push moves an already-known token to the end, so the $slice
  // cap always evicts the least recently registered device.
  await User.updateOne({ uid }, { $pull: { pushTokens: token } });
  await User.updateOne({ uid }, { $push: { pushTokens: { $each: [token], $slice: -MAX_TOKENS_PER_USER } } });
  // Same token on a new account (shared phone) must stop getting the old
  // account's transaction alerts.
  await User.updateMany({ uid: { $ne: uid }, pushTokens: token }, { $pull: { pushTokens: token } });
  await firebaseMessaging.subscribeToTopic([token], BROADCAST_TOPIC).catch((err) =>
    console.error("FCM topic subscribe failed:", err.message)
  );
}

export async function unregisterPushToken(uid, token) {
  await User.updateOne({ uid }, { $pull: { pushTokens: token } });
  await firebaseMessaging.unsubscribeFromTopic([token], BROADCAST_TOPIC).catch(() => {});
}

// Returns { devices, sent } so admin callers can report what happened.
export async function sendPushToUser(uid, { title, body, data, channel }) {
  const user = await User.findOne({ uid }).select("pushTokens").lean();
  const tokens = user?.pushTokens || [];
  if (!tokens.length) return { devices: 0, sent: 0 };

  const res = await firebaseMessaging.sendEachForMulticast({
    ...buildMessage({ title, body, data, channel }),
    tokens,
  });

  const dead = tokens.filter((_, i) => DEAD_TOKEN_CODES.has(res.responses[i].error?.code));
  if (dead.length) await User.updateOne({ uid }, { $pull: { pushTokens: { $in: dead } } });

  return { devices: tokens.length, sent: res.successCount };
}

export async function sendPushToAll({ title, body, data }) {
  await firebaseMessaging.send({
    ...buildMessage({ title, body, data, channel: CHANNELS.announcements }),
    topic: BROADCAST_TOPIC,
  });
}

// Bank-style debit/credit alert. Fire-and-forget: called after the wallet
// write has committed, and a push failure must never surface as a failed
// transaction — so this swallows (and logs) every error.
export function notifyTransaction(uid, { type, amount, title, reference, balance }) {
  const verb = type === "credit" ? "credited" : "debited";
  sendPushToUser(uid, {
    title: `${naira(amount)} ${verb}`,
    body: balance != null ? `${title} · Balance: ${naira(balance)}` : title,
    data: { route: "/transactions", reference },
    channel: CHANNELS.transactions,
  }).catch((err) => console.error(`Transaction push failed for ${reference}:`, err.message));
}
