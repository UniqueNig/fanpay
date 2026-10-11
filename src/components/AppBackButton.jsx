import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";

// Android hardware/gesture Back inside the app. On the two "home" screens
// it minimises the app like any native app would, rather than stepping back
// into login/signup or the welcome screen. Everywhere else it goes back one
// screen. No-op on the website. Renders nothing.
const ROOT_PATHS = new Set(["/", "/dashboard"]);

const AppBackButton = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const pathRef = useRef(location.pathname);
  const navigateRef = useRef(navigate);
  useEffect(() => {
    pathRef.current = location.pathname;
    navigateRef.current = navigate;
  });

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let handle;
    let cancelled = false;

    import("@capacitor/app").then(async ({ App }) => {
      const h = await App.addListener("backButton", ({ canGoBack }) => {
        if (ROOT_PATHS.has(pathRef.current)) App.minimizeApp();
        else if (canGoBack) navigateRef.current(-1);
        else navigateRef.current("/", { replace: true });
      });
      if (cancelled) h.remove();
      else handle = h;
    });

    return () => {
      cancelled = true;
      handle?.remove();
    };
  }, []);

  return null;
};

export default AppBackButton;
