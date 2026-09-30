import React from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import BackToTop from "../components/BackToTop";
import SEO from "../components/SEO";

// Public (no login) page — Google Play requires a web link where users can
// request account and data deletion without reinstalling the app. What's
// listed as deleted/kept must match server/src/routes/adminAccountDeletions.js.
const SUPPORT_EMAIL = "faniyie9@gmail.com";

const DELETED = [
  "Your profile: name, email address and phone number",
  "Identity verification details and ID and selfie images",
  "Saved beneficiaries",
  "Login history, including IP address and device information",
  "Live chat messages",
  "Notification tokens and your sign-in account",
];

const KEPT = [
  "Records of your deposits and purchases, kept only as long as needed for legal, accounting and fraud-prevention purposes",
];

const DeleteAccount = () => (
  <div className="bg-surface min-h-screen">
    <SEO
      title="Delete Your Account"
      description="How to request deletion of your FanFi account and data."
      path="/delete-account"
    />
    <Navbar />
    <div className="pt-32 pb-20 max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
      <span className="text-iris font-dm text-sm font-medium tracking-widest uppercase">Your data</span>
      <h1 className="section-title mt-3 mb-2">Delete your FanFi account</h1>
      <p className="text-ink/50 font-dm text-sm leading-relaxed mb-10">
        You can ask us to permanently delete your FanFi account and the personal data linked to it at any time.
        Please use or withdraw any remaining wallet balance first, because it can't be recovered after deletion.
      </p>

      <div className="flex flex-col gap-8">
        <div>
          <h2 className="font-syne font-bold text-ink text-lg mb-3">Option 1: In the app</h2>
          <ol className="flex flex-col gap-2 list-decimal pl-5 text-ink/60 font-dm text-sm leading-relaxed marker:text-iris">
            <li>Open FanFi and log in.</li>
            <li>Open the menu and go to <span className="text-ink font-medium">Settings</span>.</li>
            <li>Under <span className="text-ink font-medium">Danger Zone</span>, tap <span className="text-ink font-medium">Delete My Account</span>.</li>
            <li>Optionally tell us why you're leaving, then tap <span className="text-ink font-medium">Confirm Request</span>.</li>
          </ol>
          <Link to="/settings" className="btn-iris inline-flex items-center justify-center mt-4 px-5">
            Go to Settings
          </Link>
        </div>

        <div>
          <h2 className="font-syne font-bold text-ink text-lg mb-3">Option 2: By email</h2>
          <p className="text-ink/60 font-dm text-sm leading-relaxed">
            If you can't log in, email{" "}
            <a href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Delete my FanFi account")}`} className="text-iris hover:underline">
              {SUPPORT_EMAIL}
            </a>{" "}
            from the email address registered on your account, with the subject{" "}
            <span className="text-ink font-medium">"Delete my FanFi account"</span>. We may ask you to confirm
            your identity before deleting anything, to protect your account.
          </p>
        </div>

        <div>
          <h2 className="font-syne font-bold text-ink text-lg mb-3">What happens next</h2>
          <p className="text-ink/60 font-dm text-sm leading-relaxed">
            Every request is reviewed by our team and completed within 30 days. Deletion is permanent and can't be undone.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div className="card-flat p-5">
            <h3 className="font-syne font-semibold text-ink text-sm mb-3">What we delete</h3>
            <ul className="flex flex-col gap-2 list-disc pl-5 text-ink/60 font-dm text-sm leading-relaxed marker:text-iris">
              {DELETED.map((d) => <li key={d}>{d}</li>)}
            </ul>
          </div>
          <div className="card-flat p-5">
            <h3 className="font-syne font-semibold text-ink text-sm mb-3">What we keep</h3>
            <ul className="flex flex-col gap-2 list-disc pl-5 text-ink/60 font-dm text-sm leading-relaxed marker:text-iris">
              {KEPT.map((d) => <li key={d}>{d}</li>)}
            </ul>
          </div>
        </div>

        <p className="text-ink/40 font-dm text-xs leading-relaxed">
          See our <Link to="/privacy" className="text-iris hover:underline">Privacy Policy</Link> for full details of the data we collect and how we use it.
        </p>
      </div>
    </div>
    <Footer />
    <BackToTop />
  </div>
);

export default DeleteAccount;
