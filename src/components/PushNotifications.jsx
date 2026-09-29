import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { enablePush, savePushToken } from "../push";

// Renders nothing — wires the native push plugin into the app. Mounted once
// inside BrowserRouter so a tapped notification can navigate.
const PushNotifications = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  // Refs so the listeners below are attached exactly once — depending on
  // navigate/showToast directly re-subscribed them on every route change.
  const navigateRef = useRef(navigate);
  const showToastRef = useRef(showToast);
  useEffect(() => {
    navigateRef.current = navigate;
    showToastRef.current = showToast;
  });

  // Listeners go on at startup, not after login, so a tap that cold-starts
  // the app is still delivered.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handles = [];
    let cancelled = false;

    const openRoute = (route) => {
      if (typeof route === "string" && route.startsWith("/")) navigateRef.current(route);
    };

    Promise.all([
      import("@capacitor/push-notifications"),
      import("@capacitor/local-notifications"),
    ]).then(async ([{ PushNotifications: Push }, { LocalNotifications: Local }]) => {
      const added = await Promise.all([
        Push.addListener("registration", ({ value }) => {
          savePushToken(value).catch((err) => console.error("Saving push token failed:", err));
        }),
        Push.addListener("registrationError", (err) => console.error("Push registration failed:", err)),
        // Android hands a push that arrives while the app is open to the app
        // instead of the notification bar — re-post it there as a local
        // notification so it looks the same either way. Toast as a fallback.
        Push.addListener("pushNotificationReceived", (n) => {
          const route = n.data?.route;
          Local.schedule({
            notifications: [{
              id: Math.floor(Math.random() * 2147483647),
              title: n.title || "FanFi",
              body: n.body || "",
              // Same channels as the server picks (services/push.js):
              // transaction alerts are the ones that open /transactions.
              channelId: route === "/transactions" ? "transactions" : "announcements",
              smallIcon: "ic_stat_notify",
              iconColor: "#6E64A6",
              extra: { route },
            }],
          }).catch(() => {
            showToastRef.current([n.title, n.body].filter(Boolean).join(" — "), "info");
          });
        }),
        Push.addListener("pushNotificationActionPerformed", ({ notification }) => openRoute(notification.data?.route)),
        Local.addListener("localNotificationActionPerformed", ({ notification }) => openRoute(notification.extra?.route)),
      ]);
      if (cancelled) added.forEach((h) => h.remove());
      else handles = added;
    });

    return () => {
      cancelled = true;
      handles.forEach((h) => h.remove());
    };
  }, []);

  // Re-registering on every login is cheap and keeps the server's token
  // current if FCM rotated it or another account used this phone meanwhile.
  useEffect(() => {
    if (user) enablePush().catch((err) => console.error("Enabling push failed:", err));
  }, [user]);

  return null;
};

export default PushNotifications;
