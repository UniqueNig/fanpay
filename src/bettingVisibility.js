import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { api } from "./api";

// Betting is website-first: the Android app shows it only when an admin turns
// on Settings > appFeatures.betting (Google Play restricts apps that move
// money into gambling accounts). The answer is fetched once per app session.
const isNative = Capacitor.isNativePlatform();
let cached = isNative ? null : true;
let pending = null;

function loadShowInApp() {
  pending ||= api
    .get("/vtu/betting/options")
    .then((d) => (cached = !!d.showInApp))
    .catch(() => (cached = false));
  return pending;
}

export function useBettingVisible() {
  const [visible, setVisible] = useState(cached === true);
  useEffect(() => {
    if (cached !== null) return;
    let alive = true;
    loadShowInApp().then((v) => alive && setVisible(v));
    return () => { alive = false; };
  }, []);
  return visible;
}
