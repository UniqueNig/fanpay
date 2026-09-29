import { Capacitor } from "@capacitor/core";
import { api } from "./api";

// Push notifications exist only in the native app (FCM on Android) — every
// function here is a no-op on the website.
const isNative = Capacitor.isNativePlatform();
const TOKEN_KEY = "fanfi-push-token";


// Channel ids must match CHANNELS in server/src/services/push.js. Android
// lets users mute each one separately under the app's notification settings.
const CHANNELS = [
  { id: "transactions", name: "Transaction alerts", description: "Debits, credits and refunds on your wallet", importance: 5 },
  { id: "announcements", name: "Announcements", description: "News and offers from FanFi", importance: 3 },
];

export async function savePushToken(token) {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch { /* storage unavailable — only affects cleanup on logout */ }
  await api.post("/users/me/push-token", { token });
}

// Asks permission (first time only — Android remembers the answer) and
// registers with FCM; the token arrives via the "registration" listener in
// components/PushNotifications.jsx.
export async function enablePush() {
  if (!isNative) return;
  // Destructure from the module — never return a Capacitor plugin from a
  // promise: resolving it probes .then, which the plugin proxy forwards to
  // native and throws "PushNotifications.then() is not implemented".
  const { PushNotifications } = await import("@capacitor/push-notifications");

  let { receive } = await PushNotifications.checkPermissions();
  if (receive === "prompt" || receive === "prompt-with-rationale") {
    ({ receive } = await PushNotifications.requestPermissions());
  }
  if (receive !== "granted") return;

  await Promise.all(CHANNELS.map((c) => PushNotifications.createChannel(c)));
  await PushNotifications.register();
}

// Called on logout, while still signed in, so the server stops sending this
// account's alerts to this phone.
export async function disablePush() {
  if (!isNative) return;
  let token = null;
  try {
    token = localStorage.getItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
  } catch { /* nothing stored */ }
  if (token) await api.post("/users/me/push-token/remove", { token }).catch(() => {});
}
