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

    import("@capacitor/push-notifications").then(async ({ PushNotifications: Push }) => {
      const added = await Promise.all([
        Push.addListener("registration", ({ value }) => {
          savePushToken(value).catch((err) => console.error("Saving push token failed:", err));
        }),
        Push.addListener("registrationError", (err) => console.error("Push registration failed:", err)),
        // Android doesn't display a notification that arrives while the app
        // is open, so show it as a toast instead.
        Push.addListener("pushNotificationReceived", (n) => {
          showToastRef.current([n.title, n.body].filter(Boolean).join(" — "), "info");
        }),
        Push.addListener("pushNotificationActionPerformed", ({ notification }) => {
          const route = notification.data?.route;
          if (typeof route === "string" && route.startsWith("/")) navigateRef.current(route);
        }),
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
