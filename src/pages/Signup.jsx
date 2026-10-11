import React, { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { FiUser, FiMail, FiLock, FiPhone, FiGift, FiArrowRight, FiEye, FiEyeOff } from "react-icons/fi";
import FanFiLogo from "../components/FanFiLogo";
import PasswordChecklist, { isPasswordValid } from "../components/PasswordChecklist";
import SEO from "../components/SEO";

const GoogleIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844c-.209 1.125-.843 2.078-1.796 2.717v2.258h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
    <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
    <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
    <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
  </svg>
);

const Signup = () => {
  const [searchParams] = useSearchParams();
  const [form, setForm] = useState({ fullName: "", email: "", phone: "", password: "", confirm: "", referralCode: searchParams.get("ref") || "" });
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState("");
  const { signup, loginWithGoogle } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const handleChange = (field) => (e) =>
    setForm((prev) => ({ ...prev, [field]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    // No top-banner message here — the live "Passwords do not match" text
    // under Confirm Password already covers it, right where the user's
    // looking, without needing to scroll up to find out why nothing happened.
    if (form.password !== form.confirm) return;
    if (!isPasswordValid(form.password)) {
      setError("Password doesn't meet all the requirements below.");
      return;
    }
    setLoading(true);
    try {
      await signup(form.email, form.password, form.fullName, form.phone, form.referralCode.trim());
      showToast("Account created successfully. Welcome to FanFi!", "success");
      navigate("/dashboard", { replace: true });
    } catch (err) {
      const msg = err.message || "Failed to create account. Try again.";
      setError(msg);
      showToast(msg, "error");
    }
    setLoading(false);
  };

  const handleGoogle = async () => {
    setError("");
    setGoogleLoading(true);
    try {
      await loginWithGoogle(form.referralCode.trim());
      showToast("Account created successfully. Welcome to FanFi!", "success");
      navigate("/dashboard", { replace: true });
    } catch (err) {
      if (err.code !== "auth/popup-closed-by-user") {
        const msg =
          err.code === "auth/unauthorized-domain"
            ? "This site isn't authorized for Google sign-in yet — add it under Firebase Console → Authentication → Settings → Authorized domains."
            : "Google sign-up failed. Please try again.";
        setError(msg);
        showToast(msg, "error");
      }
    }
    setGoogleLoading(false);
  };

  const fields = [
    { icon: <FiUser size={15} />, label: "Full Name", type: "text", key: "fullName", placeholder: "John Doe" },
    { icon: <FiMail size={15} />, label: "Email Address", type: "email", key: "email", placeholder: "you@example.com" },
    { icon: <FiPhone size={15} />, label: "Phone Number", type: "tel", key: "phone", placeholder: "08012345678" },
  ];

  return (
    <div className="min-h-screen bg-surface mesh-bg flex items-center justify-center px-4 py-12">
      <SEO
        title="Create Your Free Account"
        description="Open a free FanFi account — fund your wallet, buy airtime and data, and pay bills in minutes."
        path="/signup"
      />
      <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-transparent via-iris to-transparent" />

      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link to="/" className="inline-flex items-center justify-center mb-6">
            <FanFiLogo className="h-10 w-auto" />
          </Link>
          <h1 className="font-syne font-bold text-2xl text-ink mb-2">Create your account</h1>
          <p className="text-ink/50 font-dm text-sm">Free forever. No hidden charges.</p>
        </div>

        <div className="card-flat p-8">
          {error && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mb-5 text-red-400 font-dm text-sm">
              {error}
            </div>
          )}

          {/* Google Sign-Up */}
          <button
            onClick={handleGoogle}
            disabled={googleLoading || loading}
            className="w-full flex items-center justify-center gap-3 bg-surface border border-line hover:bg-surface hover:border-line text-ink font-dm text-sm font-medium px-4 py-3 rounded-xl transition-all duration-200 mb-5 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <GoogleIcon />
            {googleLoading ? "Signing up with Google..." : "Continue with Google"}
          </button>

          {/* Divider */}
          <div className="flex items-center gap-3 mb-5">
            <div className="flex-1 h-px bg-surface" />
            <span className="text-ink/30 font-dm text-xs">or sign up with email</span>
            <div className="flex-1 h-px bg-surface" />
          </div>

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {fields.map((f) => (
              <div key={f.key}>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">{f.label}</label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30">{f.icon}</span>
                  <input
                    type={f.type}
                    value={form[f.key]}
                    onChange={handleChange(f.key)}
                    className="input-field-light pl-10"
                    placeholder={f.placeholder}
                    required
                  />
                </div>
              </div>
            ))}

            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Password</label>
              <div className="relative">
                <FiLock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
                <input
                  type={showPw ? "text" : "password"}
                  value={form.password}
                  onChange={handleChange("password")}
                  className="input-field-light pl-10 pr-10"
                  placeholder="Create a password"
                  required
                />
                <button type="button" onClick={() => setShowPw(!showPw)} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-ink/30 hover:text-ink/60">
                  {showPw ? <FiEyeOff size={15} /> : <FiEye size={15} />}
                </button>
              </div>
              {form.password && <PasswordChecklist password={form.password} />}
            </div>

            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Confirm Password</label>
              <div className="relative">
                <FiLock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
                <input
                  type="password"
                  value={form.confirm}
                  onChange={handleChange("confirm")}
                  className="input-field-light pl-10"
                  placeholder="Repeat password"
                  required
                />
              </div>
              {form.confirm && (
                <p className={`font-dm text-xs mt-1.5 ${form.confirm === form.password ? "text-iris" : "text-red-400"}`}>
                  {form.confirm === form.password ? "Passwords match" : "Passwords do not match"}
                </p>
              )}
            </div>

            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Referral Code (optional)</label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30"><FiGift size={15} /></span>
                <input
                  type="text"
                  value={form.referralCode}
                  onChange={handleChange("referralCode")}
                  className="input-field-light pl-10 uppercase"
                  placeholder="Got a code from a friend?"
                />
              </div>
            </div>

            <p className="text-ink/30 font-dm text-xs">
              By creating an account, you agree to our{" "}
              <Link to="/terms" target="_blank" className="text-iris hover:underline">Terms of Service</Link>{" "}
              and{" "}
              <Link to="/privacy" target="_blank" className="text-iris hover:underline">Privacy Policy</Link>.
            </p>

            <button
              type="submit"
              disabled={loading || googleLoading}
              className="btn-iris flex items-center justify-center gap-2 mt-1 disabled:opacity-60"
            >
              {loading ? "Creating account..." : <>Create Account <FiArrowRight size={14} /></>}
            </button>
          </form>

          <p className="text-center text-ink/40 font-dm text-sm mt-6">
            Already have an account?{" "}
            <Link to="/login" className="text-iris hover:underline font-medium">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Signup;
