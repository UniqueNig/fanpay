import React from "react";
import { Link, Navigate } from "react-router-dom";
import { FiZap, FiLock, FiFileText } from "react-icons/fi";
import { useAuth } from "../context/AuthContext";
import SEO from "../components/SEO";

// What "/" shows inside the mobile app instead of the marketing homepage:
// someone who installed the app has already decided, so it goes straight to
// the dashboard when signed in, or to sign up / log in when not. The
// website keeps the full marketing Home page (see App.jsx).
const FEATURES = [
  { icon: FiZap, text: "Airtime, data and bills in seconds" },
  { icon: FiLock, text: "Every payment protected by your PIN" },
  { icon: FiFileText, text: "A receipt for every transaction" },
];

const AppWelcome = () => {
  const { user, loading } = useAuth();

  // Blank brand background while Firebase restores the session, so a
  // signed-in user never sees the welcome buttons flash before redirecting.
  if (loading) return <div className="min-h-screen bg-surface mesh-bg" />;
  if (user) return <Navigate to="/dashboard" replace />;

  return (
    <div className="min-h-screen bg-surface mesh-bg flex flex-col px-6 pt-16 pb-8">
      <SEO title="Welcome" description="Sign in or create your FanFi account." path="/" noindex />

      <div className="flex-1 flex flex-col items-center justify-center text-center">
        <img
          src="/brand/fanfi-icon.svg"
          alt=""
          className="w-24 h-24 rounded-[28px] shadow-2xl shadow-iris/30 mb-7"
        />
        <h1 className="font-syne font-extrabold text-ink text-4xl tracking-tight mb-3">
          Fan<span className="text-iris">Fi</span>
        </h1>
        <p className="text-ink/60 font-dm text-base leading-relaxed max-w-xs">
          Fund your wallet once.<br />
          Recharge and pay bills any time.
        </p>

        <ul className="mt-10 flex flex-col gap-3 w-full max-w-xs text-left">
          {FEATURES.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-3">
              <span className="w-9 h-9 rounded-xl bg-iris/15 border border-iris/25 flex items-center justify-center shrink-0">
                <Icon className="text-iris" size={16} />
              </span>
              <span className="text-ink/75 font-dm text-sm">{text}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="w-full max-w-sm mx-auto flex flex-col gap-3">
        <Link to="/signup" className="btn-iris flex items-center justify-center">
          Create account
        </Link>
        <Link
          to="/login"
          className="flex items-center justify-center font-dm text-sm font-semibold text-ink border border-line rounded-xl py-3.5 hover:bg-iris/10 transition-colors"
        >
          I already have an account
        </Link>
        <p className="text-ink/35 font-dm text-xs text-center mt-3 leading-relaxed">
          By continuing, you agree to our{" "}
          <Link to="/terms" className="text-iris hover:underline">Terms</Link> and{" "}
          <Link to="/privacy" className="text-iris hover:underline">Privacy Policy</Link>.
        </p>
      </div>
    </div>
  );
};

export default AppWelcome;
