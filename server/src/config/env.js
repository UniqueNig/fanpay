import "dotenv/config";

const required = [
  "MONGODB_URI",
  "PAYSTACK_SECRET_KEY",
  "MASKAWASUB_API_KEY",
];

const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
}

if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON && !process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
  throw new Error(
    "Set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_SERVICE_ACCOUNT_PATH so the server can verify Firebase ID tokens."
  );
}

export const env = {
  port: process.env.PORT || 4000,
  // Comma-separated so both a local dev frontend and the deployed one can hit
  // the same backend without editing env vars every time you switch between them.
  // The Capacitor mobile app's WebView origins (Android, iOS) are always
  // allowed on top of that, so shipping the app never needs an env change.
  allowedOrigins: [
    ...(process.env.ALLOWED_ORIGIN || "http://localhost:5173").split(","),
    // The live website: fanfi.pages.dev (Cloudflare, forwards to Vercel) plus
    // the Vercel addresses, which redirect to it but a tab opened before the
    // switch may still call from.
    "https://fanfi.pages.dev",
    "https://fanfi-ng.vercel.app",
    "https://fanpay-peach.vercel.app",
    "https://localhost",
    "capacitor://localhost",
  ]
    .map((o) => o.trim())
    .filter(Boolean),
  mongodbUri: process.env.MONGODB_URI,
  firebaseServiceAccountJson: process.env.FIREBASE_SERVICE_ACCOUNT_JSON,
  firebaseServiceAccountPath: process.env.FIREBASE_SERVICE_ACCOUNT_PATH,
  paystackSecretKey: process.env.PAYSTACK_SECRET_KEY,
  maskawasubApiKey: process.env.MASKAWASUB_API_KEY,
  maskawasubBaseUrl: process.env.MASKAWASUB_BASE_URL || "https://www.maskawasub.com/api",
  // Not in `required` above yet — the virtual-account funding feature isn't
  // built out on the frontend yet, so the server should still boot without
  // it while that's in progress.
  aspfiySecretKey: process.env.ASPFIY_SECRET_KEY,
  aspfiyBaseUrl: process.env.ASPFIY_BASE_URL || "https://api-v1.aspfiy.com",
  // Aspfiy needs a real, internet-reachable URL to send funding webhooks to
  // — passed at reservation time (services/aspfiy.js). localhost only works
  // once this is actually deployed, or tunneled (ngrok etc.) for local testing.
  publicApiUrl: process.env.PUBLIC_API_URL || `http://localhost:${process.env.PORT || 4000}`,
  // Not required — the AI support chat can't work without it, but nothing
  // else in the app depends on it, so the server shouldn't refuse to boot
  // for accounts that haven't set this up yet.
  anthropicApiKey: process.env.ANTHROPIC_API_KEY,
  anthropicModel: process.env.ANTHROPIC_MODEL || "claude-sonnet-5",
  // Setsub (2026-08-11) — replaced VTpass for electricity/cable/WAEC/JAMB and
  // Maskawasub for airtime; data purchases stay on Maskawasub. Login-based
  // (email/password), not a static API key like the other two providers —
  // see services/setsub.js for the token-caching login flow. Not in
  // `required` above — same reasoning as the other VTU providers, the server
  // should still boot before these are configured.
  // TopUpHubb — betting wallet funding (services/topuphubb.js). Not required
  // at boot, same as the other VTU providers: the Betting page just reports
  // the service unavailable until TOPUPHUBB_API_KEY is set.
  topuphubbApiKey: process.env.TOPUPHUBB_API_KEY,
  // Shared with the Cloudflare Worker in front of the API (cloudflare/api-proxy.js)
  // so the server can trust the real client IP it forwards. Optional.
  proxySecret: process.env.PROXY_SECRET,
  topuphubbBaseUrl: process.env.TOPUPHUBB_BASE_URL || "https://www.topuphubb.com/api/v1",
  setsubBaseUrl: process.env.SETSUB_BASE_URL || "https://sandbox.setsub.com/api/v1",
  setsubEmail: process.env.SETSUB_EMAIL,
  setsubPassword: process.env.SETSUB_PASSWORD,
  // Setsub's OWN reseller-account transaction PIN (authorizes purchases
  // against FanFi's Setsub wallet) — unrelated to a FanFi customer's own
  // PIN, which is verified separately, before this is ever reached (see
  // routes/vtu.js's requireBalanceAndPin).
  setsubTransactionPin: process.env.SETSUB_TRANSACTION_PIN,
  // Not in `required` above — missing these should only break KYC uploads
  // (checked lazily in config/cloudinary.js), not take down the whole server
  // on deploy before the operator has had a chance to set them.
  cloudinaryCloudName: process.env.CLOUDINARY_CLOUD_NAME,
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY,
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET,
  // Also optional — missing this should just silently skip sending emails
  // (see config/resend.js), never block signup or an admin's KYC/PIN review.
  resendApiKey: process.env.RESEND_API_KEY,
  resendFromEmail: process.env.RESEND_FROM_EMAIL,
  // Where the deployed frontend lives — used by services/email.js to build
  // an absolute logo image URL and "Open FanFi" link (email clients render
  // their own DOM, not this app's, so relative paths don't work). Same
  // fallback src/components/SEO.jsx already uses for og:url, so the two
  // stay in sync without a shared config file.
  publicAppUrl: (process.env.PUBLIC_APP_URL || "https://fanfi.pages.dev").replace(/\/+$/, ""),
};
