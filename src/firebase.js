import { initializeApp } from "firebase/app";
import { getAuth, initializeAuth, indexedDBLocalPersistence } from "firebase/auth";
import { Capacitor } from "@capacitor/core";
import { getFirestore } from "firebase/firestore";
import { getAnalytics, isSupported } from "firebase/analytics";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
  measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID,
};

if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
  throw new Error(
    "Missing Firebase config — copy .env.example to .env and fill in the VITE_FIREBASE_* values."
  );
}

const app = initializeApp(firebaseConfig);

// Inside the native app shell getAuth() tries to load Firebase's popup/redirect
// iframe helper, which hangs in the WebView — initializeAuth with explicit
// persistence skips it. Google sign-in on native goes through the
// @capacitor-firebase/authentication plugin instead (see AuthContext).
export const auth = Capacitor.isNativePlatform()
  ? initializeAuth(app, { persistence: indexedDBLocalPersistence })
  : getAuth(app);
// Used only by the Live Chat feature, which needs true real-time updates
// that a REST API can't give you. Everything else in this app deliberately
// goes through the api.js REST client instead of touching Firestore
// directly from the browser.
export const db = getFirestore(app);

export let analytics = null;
isSupported().then((supported) => {
  if (supported) analytics = getAnalytics(app);
});

export default app;
