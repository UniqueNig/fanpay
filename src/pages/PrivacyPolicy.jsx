import React from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import BackToTop from "../components/BackToTop";
import SEO from "../components/SEO";

// Keep this in step with what the app actually does — it's also the source
// for the Google Play Data Safety form. Account deletion behaviour described
// under "How long we keep it" is implemented in
// server/src/routes/adminAccountDeletions.js.
const SECTIONS = [
  {
    title: "What we collect",
    body: "We only collect what we need to run your account and deliver what you buy:",
    items: [
      "Account details: your name, email address and phone number.",
      "Identity verification (only if you choose to verify): your ID type and number, such as your NIN, a photo of your ID and a selfie.",
      "Transaction details: amounts, the phone, meter, smartcard or account numbers you pay for, and any beneficiaries you save for quick repeat payments.",
      "Payment details: card payments are entered directly with Paystack. We never see or store your full card number or CVV.",
      "Device and security information: your IP address and device or browser type when you sign up and each time you log in, used to keep your account secure and prevent fraud.",
      "Notification token: if you allow notifications in the mobile app, a device token that lets us send you transaction alerts and announcements.",
      "Support messages: anything you send us through the in-app live chat.",
      "Usage data: basic, aggregated information about how the website is used, to help us improve it.",
    ],
  },
  {
    title: "How we use it",
    body: "Your information is used to run your account: signing you in, processing deposits and purchases, verifying your identity where required, preventing fraud, answering your support questions, and sending you alerts about your account and transactions. We don't sell your personal information to anyone, and we don't show you third-party ads.",
  },
  {
    title: "Who we share it with",
    body: "We share information only with the service providers that make FanFi work, and only what each one needs:",
    items: [
      "Paystack, for card and bank payments into your wallet.",
      "Aspfiy and its partner banks (Paga, PalmPay), to create your dedicated funding account for bank transfers.",
      "Our airtime, data, bill and exam PIN providers, to deliver what you buy (for example, the phone or meter number and amount).",
      "Google Firebase, for sign-in, push notifications, live chat storage and website analytics.",
      "Cloudinary, for secure, access-controlled storage of identity verification images.",
      "Resend, to send you account and transaction emails.",
      "Anthropic, whose AI assistant helps answer live chat messages. Please don't share passwords, PINs or card details in chat.",
    ],
    after: "We may also disclose information if the law requires it, for example in response to a valid request from a regulator or law enforcement.",
  },
  {
    title: "How we protect it",
    body: "All data is encrypted in transit. Passwords are never stored by us, because sign-in runs through Firebase Authentication. Your transaction PIN is hashed, never stored in plain text. Identity documents are kept in access-controlled storage, viewable only by authorised staff reviewing your verification.",
  },
  {
    title: "How long we keep it",
    body: "We keep your information while your account is open. When you ask us to delete your account, we delete your profile, identity verification details and images, saved beneficiaries, login history, live chat messages and notification tokens. Records of your transactions are kept for as long as we need them to meet our legal, accounting and fraud-prevention obligations, and are not used for anything else.",
  },
  {
    title: "Your choices",
    body: "You can update your phone number and other profile details in Settings at any time, and turn notifications off in your phone's settings. You can ask us to delete your account and data from Settings in the app, or by following the steps on our",
    link: { to: "/delete-account", label: "account deletion page" },
  },
  {
    title: "Children",
    body: "FanFi is not intended for anyone under 18, and we don't knowingly collect information from children.",
  },
  {
    title: "Changes to this policy",
    body: "If we make meaningful changes, we'll update the date at the top of this page and, where appropriate, let you know in the app.",
  },
  {
    title: "Questions",
    body: "Reach us at faniyie9@gmail.com with any question about how your data is handled.",
  },
];

const PrivacyPolicy = () => (
  <div className="bg-surface min-h-screen">
    <SEO
      title="Privacy Policy"
      description="How FanFi collects, uses, and protects your information."
      path="/privacy"
    />
    <Navbar />
    <div className="pt-32 pb-20 max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
      <span className="text-iris font-dm text-sm font-medium tracking-widest uppercase">Legal</span>
      <h1 className="section-title mt-3 mb-2">Privacy Policy</h1>
      <p className="text-ink/35 font-dm text-sm mb-10">Last updated September 2026</p>

      <div className="flex flex-col gap-8">
        {SECTIONS.map((s, i) => (
          <div key={i}>
            <h2 className="font-syne font-bold text-ink text-lg mb-2">{s.title}</h2>
            <p className="text-ink/60 font-dm text-sm leading-relaxed">
              {s.body}
              {s.link && (
                <>
                  {" "}
                  <Link to={s.link.to} className="text-iris hover:underline">{s.link.label}</Link>.
                </>
              )}
            </p>
            {s.items && (
              <ul className="mt-3 flex flex-col gap-2 list-disc pl-5 text-ink/60 font-dm text-sm leading-relaxed marker:text-iris">
                {s.items.map((item, j) => <li key={j}>{item}</li>)}
              </ul>
            )}
            {s.after && <p className="text-ink/60 font-dm text-sm leading-relaxed mt-3">{s.after}</p>}
          </div>
        ))}
      </div>
    </div>
    <Footer />
    <BackToTop />
  </div>
);

export default PrivacyPolicy;
