import React, { createContext, useContext, useState, useEffect } from "react";
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  updateProfile,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithCredential,
  sendPasswordResetEmail,
} from "firebase/auth";
import { Capacitor } from "@capacitor/core";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { auth } from "../firebase";
import { api } from "../api";
import { disablePush } from "../push";

const AuthContext = createContext();

export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [userData, setUserData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);

  const fetchUserData = async () => {
    const { user: profile } = await api.get("/users/me");
    setUserData(profile);
    return profile;
  };

  // Creates the backend profile if it doesn't exist yet; idempotent, so it's
  // safe to call on every login, not just the first one. referralCode is
  // only ever consumed server-side on true first-creation (see users.js) —
  // harmless to pass on a returning-user call too, it's just ignored.
  const ensureUserProfile = async (fullName, phone, referralCode) => {
    await api.post("/users", { fullName, phone, referralCode });
  };

  const signup = async (email, password, fullName, phone, referralCode) => {
    const result = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(result.user, { displayName: fullName });
    await ensureUserProfile(fullName, phone, referralCode);
    return result;
  };

  // Fire-and-forget: records this sign-in for the admin Login Logs page.
  // Never blocks or fails the actual login on logging errors.
  const recordLogin = () => {
    api.post("/auth/log-login", {}).catch(() => {});
  };

  const login = async (email, password) => {
    const result = await signInWithEmailAndPassword(auth, email, password);
    recordLogin();
    return result;
  };

  const loginWithGoogle = async (referralCode) => {
    let result;
    if (Capacitor.isNativePlatform()) {
      // Popups don't work in the app WebView — use the native Google account
      // picker, then hand its credential to the JS SDK so auth.currentUser
      // (and the ID tokens api.js sends) work exactly as on the web.
      const native = await FirebaseAuthentication.signInWithGoogle();
      const credential = GoogleAuthProvider.credential(native.credential?.idToken);
      result = await signInWithCredential(auth, credential);
    } else {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      result = await signInWithPopup(auth, provider);
    }
    await ensureUserProfile(result.user.displayName || "", result.user.phoneNumber || "", referralCode);
    recordLogin();
    return result;
  };

  const logout = async () => {
    await disablePush();
    if (Capacitor.isNativePlatform()) await FirebaseAuthentication.signOut().catch(() => {});
    return signOut(auth);
  };

  const resetPassword = (email) => sendPasswordResetEmail(auth, email);

  // Admin status lives on the Firebase ID token as a custom claim (`admin: true`),
  // set server-side via the Firebase Admin SDK — see scripts/grant-admin.js.
  // Force-refresh so a claim granted after the user's last login is picked up
  // without requiring them to sign out and back in.
  const checkAdminStatus = async (firebaseUser, forceRefresh = false) => {
    if (!firebaseUser) {
      setIsAdmin(false);
      return false;
    }
    try {
      const tokenResult = await firebaseUser.getIdTokenResult(forceRefresh);
      const admin = tokenResult.claims?.admin === true;
      setIsAdmin(admin);
      return admin;
    } catch (err) {
      console.error("Failed to read admin claim:", err);
      setIsAdmin(false);
      return false;
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        await checkAdminStatus(firebaseUser, true);
        try {
          await fetchUserData();
        } catch (err) {
          // No Mongo profile for this Firebase account yet — most likely an
          // account created before this backend existed. Self-heal by creating
          // it now (ensureUserProfile is idempotent) instead of 404-ing forever.
          try {
            await ensureUserProfile(firebaseUser.displayName || "", firebaseUser.phoneNumber || "");
            await fetchUserData();
          } catch (err2) {
            console.error("Failed to load or create user profile:", err2);
            setUserData(null);
          }
        }
      } else {
        setUserData(null);
        setIsAdmin(false);
      }
      setLoading(false);
    });
    return unsub;
  }, []);

  // Background refresh — balance/data can change from things THIS tab never
  // triggered (a bank deposit landing via webhook, an admin credit, a
  // Setsub/Maskawasub purchase confirming asynchronously a few minutes
  // later) — without this, every page only ever shows what it fetched at
  // load time, and the only way to see a change is a manual browser
  // refresh. Polls periodically, and eagerly refetches the moment the tab
  // regains focus — the single most common real trigger (leave the app to
  // make a bank transfer, come back) shouldn't need to wait for the next
  // poll tick. Lives here, not per-page, so every page reading `userData`
  // benefits automatically.
  useEffect(() => {
    if (!user) return;

    const refresh = () => { fetchUserData().catch(() => {}); }; // transient network blip — next tick/focus retries

    const POLL_MS = 30_000;
    const interval = setInterval(refresh, POLL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        userData,
        loading,
        isAdmin,
        signup,
        login,
        loginWithGoogle,
        logout,
        resetPassword,
        fetchUserData,
        checkAdminStatus,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
