import React, { useState } from "react";
import { Link } from "react-router-dom";
import Navbar from "../../components/Navbar";
import Footer from "../../components/Footer";
import BackToTop from "../../components/BackToTop";
import SEO from "../../components/SEO";
import { FiCopy, FiCheck } from "react-icons/fi";

const CodeBlock = ({ children }) => {
  const [copied, setCopied] = useState(false);
  const text = children.trim();
  const copy = () => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="relative bg-surface border border-line rounded-xl overflow-hidden">
      <button onClick={copy} className="absolute top-2.5 right-2.5 text-ink/40 hover:text-iris">
        {copied ? <FiCheck size={14} /> : <FiCopy size={14} />}
      </button>
      <pre className="p-4 pr-10 overflow-x-auto font-mono text-xs text-ink/80 leading-relaxed">{text}</pre>
    </div>
  );
};

const Code = ({ children }) => (
  <code className="bg-surface border border-line rounded px-1.5 py-0.5 text-xs">{children}</code>
);

const Section = ({ id, title, children }) => (
  <div id={id} className="mb-9 scroll-mt-28">
    <h2 className="font-syne font-bold text-ink text-lg mb-3">{title}</h2>
    <div className="flex flex-col gap-3">{children}</div>
  </div>
);

const SubSection = ({ title, children }) => (
  <div className="mt-2">
    <h3 className="font-syne font-semibold text-ink text-sm mb-2">{title}</h3>
    <div className="flex flex-col gap-3">{children}</div>
  </div>
);

const BASE_URL = "https://fanfi-api.fanfi-ng.workers.dev/api/v1";

const TOC = [
  { id: "base-url", label: "Base URL" },
  { id: "auth", label: "Authentication" },
  { id: "sandbox-vs-live", label: "Sandbox vs. Live" },
  { id: "sandbox-balance", label: "Sandbox Balance" },
  { id: "simulating", label: "Simulating Outcomes" },
  { id: "test-data", label: "Test Data" },
  { id: "idempotency", label: "Idempotency Keys" },
  { id: "rate-limits", label: "Rate Limits" },
  { id: "errors", label: "Errors" },
  { id: "airtime", label: "Airtime" },
  { id: "data", label: "Data" },
  { id: "electricity", label: "Electricity" },
  { id: "cable", label: "Cable TV" },
  { id: "exam", label: "WAEC & JAMB" },
  { id: "transactions", label: "Checking a Transaction" },
  { id: "webhooks", label: "Webhooks" },
  { id: "coming-later", label: "Coming Later" },
];

const DeveloperDocs = () => (
  <div className="bg-surface min-h-screen">
    <SEO
      title="API Documentation"
      description="Everything needed to call the FanFi purchase API from your own app — authentication, sandbox testing, and every service, with examples."
      path="/developer/docs"
    />
    <Navbar />
    <div className="pt-32 pb-20 max-w-3xl mx-auto px-4 sm:px-6 lg:px-8">
      <span className="text-iris font-dm text-sm font-medium tracking-widest uppercase">Developer API</span>
      <h1 className="section-title mt-3 mb-6">API Documentation</h1>
      <p className="text-ink/60 font-dm text-base leading-relaxed mb-8">
        Airtime, data, electricity, cable TV, and WAEC/JAMB pins — everything needed to call the FanFi purchase API
        from your own app, test it safely in sandbox first, and go live.
      </p>

      {/* Table of contents */}
      <div className="card-flat p-5 mb-10 flex flex-wrap gap-x-4 gap-y-2">
        {TOC.map((t) => (
          <a key={t.id} href={`#${t.id}`} className="text-iris/80 hover:text-iris font-dm text-xs">
            {t.label}
          </a>
        ))}
      </div>

      <Section id="base-url" title="Base URL">
        <p className="text-ink/60 font-dm text-sm">
          <Code>{BASE_URL}</Code> in production. Locally, this is <Code>http://localhost:4000/api/v1</Code> against
          a backend you're running yourself.
        </p>
      </Section>

      <Section id="auth" title="Authentication">
        <p className="text-ink/60 font-dm text-sm">
          Every request needs an <Code>X-Api-Key</Code> header.
          Generate a key on the <Link to="/developer" className="text-iris hover:underline">Developer API</Link> page — it's shown
          in full exactly once at creation, so save it immediately. There's no username/password or OAuth flow — the key is the whole credential.
        </p>
        <p className="text-ink/60 font-dm text-sm">
          Keys are prefixed <Code>fk_sandbox_...</Code> or <Code>fk_live_...</Code> so you can tell which
          environment a key belongs to at a glance, and mistakes (a sandbox key pasted into a production deploy) fail loudly
          instead of quietly doing the wrong thing.
        </p>
        <CodeBlock>{`curl -H "X-Api-Key: fk_sandbox_..." ${BASE_URL}/data-plans/mtn`}</CodeBlock>
      </Section>

      <Section id="sandbox-vs-live" title="Sandbox vs. Live">
        <p className="text-ink/60 font-dm text-sm">
          <strong>Sandbox</strong> keys work immediately after you generate one — no approval needed. Purchases never touch a
          real network or real money, and never touch your actual FanFi wallet either — they spend a separate, fake balance
          (see below). Build and fully test your integration here first.
        </p>
        <p className="text-ink/60 font-dm text-sm">
          <strong>Live</strong> keys deliver the real thing — real airtime, a real electricity token, a real subscription — and
          debit your actual FanFi wallet balance, the same one shown on your dashboard, not a separate one. A live key needs a
          website URL on file and admin approval first; request it from your{" "}
          <Link to="/developer" className="text-iris hover:underline">Developer API</Link> page once you've tested against sandbox.
        </p>
        <p className="text-ink/60 font-dm text-sm">
          One real behavioral difference to design around: live purchases are <strong>asynchronous</strong>. A live response
          reports <Code>"status": "processing"</Code> immediately, not a final outcome — see{" "}
          <a href="#transactions" className="text-iris hover:underline">Checking a Transaction</a> for how to find out what actually
          happened. Sandbox responses are synchronous and immediate (or simulated-pending, if you ask for that — see below), since
          nothing real is ever in flight.
        </p>
      </Section>

      <Section id="sandbox-balance" title="Sandbox Balance">
        <p className="text-ink/60 font-dm text-sm">
          Every developer account starts with <strong>₦500,000</strong> of pure test money, tracked separately from your real
          FanFi wallet. Sandbox purchases spend it down like a real balance would — including a genuine{" "}
          <Code>Insufficient sandbox balance</Code> error if you run it out — so you can actually test that failure path, not
          just imagine it.
        </p>
        <p className="text-ink/60 font-dm text-sm">
          It's fake money with no real funding source, so when you run it down testing: reset it back to ₦500,000 any time from
          the <Link to="/developer" className="text-iris hover:underline">Developer API</Link> page — self-serve, no admin
          involved, as many times as you like.
        </p>
      </Section>

      <Section id="simulating" title="Simulating Outcomes">
        <p className="text-ink/60 font-dm text-sm">
          Every purchase endpoint (never the plan/verify GET endpoints) accepts an optional{" "}
          <Code>simulate</Code> field, <strong>sandbox keys only</strong> — omit it, or send it with a live key, and it's
          ignored (GET endpoints) or rejected with a <Code>400</Code> (purchase endpoints, so you find out immediately if a
          test-only field accidentally shipped to production, rather than it silently doing nothing).
        </p>
        <CodeBlock>{`"simulate": "success"   // default if omitted — behaves like a real successful purchase
"simulate": "failed"    // request is declined, exactly like a real provider failure would be —
                        // your wallet/sandbox balance is never charged, same as a real decline
"simulate": "pending"   // request is accepted (money leaves the sandbox balance, same as it
                        // would for a real "processing" purchase) but never resolves further —
                        // use this to test how your app behaves while waiting on a result`}</CodeBlock>
        <p className="text-ink/60 font-dm text-sm">
          Electricity and cable's <em>verify</em> endpoints also accept <Code>?simulate=failed</Code> as a query param, to test
          your "invalid meter/smartcard number" handling without needing a real one — any other value (or omitting it) fabricates
          a plausible test customer instead, since sandbox has no real numbers to check against.
        </p>
      </Section>

      <Section id="test-data" title="Test Data">
        <p className="text-ink/60 font-dm text-sm">
          There's no fixed list of magic phone/meter/card numbers to look up — in sandbox, <strong>any realistically-formatted
          number works</strong>, for every service. Verify and purchase calls fabricate a plausible response for whatever you
          send; the <Code>simulate</Code> field above is what actually controls the outcome, not the number itself. Anything
          you make up, as long as it's the right length, is fine to reuse across every example on this page.
        </p>
        <CodeBlock>{`phone (airtime, data)               08012345678         — any 10-11 digit number
meterNumber (electricity)           12345678011         — any number, any length works in sandbox
smartCardNumber (cable)             1212121212          — any number, any length works in sandbox
WAEC / JAMB                         no number needed — just a valid variationCode from GET /exam-plans`}</CodeBlock>
        <p className="text-ink/60 font-dm text-sm">
          <strong>This is sandbox-only.</strong> A live key hits the real network — a made-up meter or smartcard number will
          genuinely fail verification there, the same way it would on FanFi's own consumer app. Don't carry a sandbox test
          number into a live integration expecting it to work.
        </p>
      </Section>

      <Section id="idempotency" title="Idempotency Keys">
        <p className="text-ink/60 font-dm text-sm">
          Every purchase reference is generated server-side, so if a request times out and you genuinely don't know whether it
          landed, a blind retry can create a second, separately-charged purchase. Send an <Code>Idempotency-Key</Code> header —
          any string you generate, unique per purchase attempt — on <Code>POST /airtime</Code>, <Code>/data</Code>,{" "}
          <Code>/bill</Code>, and <Code>/exam</Code>, and a retry with the <strong>same key</strong> replays the original
          result instead of purchasing again.
        </p>
        <CodeBlock>{`curl -X POST ${BASE_URL}/airtime \\
  -H "X-Api-Key: fk_sandbox_..." \\
  -H "Idempotency-Key: order-48213-attempt-1" \\
  -H "Content-Type: application/json" \\
  -d '{"network":"mtn","phone":"08012345678","amount":500}'`}</CodeBlock>
        <p className="text-ink/60 font-dm text-sm">
          A replayed response looks exactly like a normal success response, plus <Code>"replayed": true</Code> so you can tell
          the two apart if you're logging. Keys are scoped to your own developer account (no collision risk with anyone else's
          key strings) and expire after 24 hours — reuse a key beyond that window and it's treated as a fresh purchase. Entirely
          optional: omit the header and every request is purchased independently, as before.
        </p>
      </Section>

      <Section id="rate-limits" title="Rate Limits">
        <p className="text-ink/60 font-dm text-sm">
          Each key defaults to 30 requests/minute, on top of a 60 requests/minute floor per IP address across all keys. If you
          need more, mention it when requesting live approval — it's a per-key setting an admin can raise.
        </p>
      </Section>

      <Section id="errors" title="Errors">
        <p className="text-ink/60 font-dm text-sm">Every error is a plain JSON object with an <Code>error</Code> string.</p>
        <CodeBlock>{`401  Missing, invalid, or revoked API key
403  Developer account suspended, or a live key used before approval
400  Insufficient balance (real or sandbox), invalid/missing fields, "simulate" sent on a live key
404  Transaction reference not found (GET /transactions/:reference)
502  Upstream delivery failed, or a simulated sandbox failure — nothing was charged`}</CodeBlock>
        <p className="text-ink/60 font-dm text-sm">
          A <Code>502</Code> — real or simulated — always means the debit was refunded (live) or never applied (sandbox). You're
          never left charged for a failed purchase.
        </p>
      </Section>

      <Section id="airtime" title="Airtime">
        <SubSection title="POST /airtime">
          <CodeBlock>{`POST ${BASE_URL}/airtime
X-Api-Key: fk_sandbox_...
Content-Type: application/json

{
  "network": "mtn",       // mtn | airtel | glo | 9mobile
  "phone": "08012345678",
  "amount": 500,          // minimum 100
  "simulate": "success"   // optional, sandbox only
}`}</CodeBlock>
          <CodeBlock>{`200 OK
{
  "success": true,
  "status": "processing",     // live: always "processing" — see Checking a Transaction
                               // sandbox: "successful" | "processing" | (a 502 if simulate: "failed")
  "requestId": "1785...",
  "reference": "AIR-1785...",
  "amountCharged": 500
}`}</CodeBlock>
        </SubSection>
      </Section>

      <Section id="data" title="Data">
        <SubSection title="GET /data-plans/:network">
          <p className="text-ink/60 font-dm text-sm">
            Lists real, currently-priced data plans for a network (<Code>mtn</Code>, <Code>airtel</Code>, <Code>glo</Code>, or{" "}
            <Code>9mobile</Code>). Call this before <Code>POST /data</Code> — <Code>variationCode</Code> must come from here,
            never guessed.
          </p>
          <CodeBlock>{`GET ${BASE_URL}/data-plans/mtn
X-Api-Key: fk_sandbox_...

200 OK
{
  "plans": [
    { "variationCode": "497", "name": "1.0GB (SME)", "amount": 250, "planType": "SME", "validity": "30 days", "size": "1.0GB" },
    ...
  ]
}`}</CodeBlock>
        </SubSection>
        <SubSection title="POST /data">
          <CodeBlock>{`POST ${BASE_URL}/data
X-Api-Key: fk_sandbox_...
Content-Type: application/json

{
  "network": "mtn",
  "phone": "08012345678",
  "variationCode": "497",
  "simulate": "success"   // optional, sandbox only
}`}</CodeBlock>
          <p className="text-ink/60 font-dm text-sm">
            <Code>amountCharged</Code> is the real, server-resolved price for that plan — never send or trust a client-side
            amount for data, only the plan's own code. Unlike airtime, a real data purchase reports its actual status
            immediately — data isn't async the way the other services are.
          </p>
        </SubSection>
      </Section>

      <Section id="electricity" title="Electricity">
        <p className="text-ink/60 font-dm text-sm">
          Valid <Code>provider</Code> values: <Code>Ikeja Electric</Code>, <Code>Eko Electric</Code>, <Code>Abuja Electric</Code>,{" "}
          <Code>Kano Electric</Code>, <Code>Enugu Electric</Code>, <Code>Port Harcourt Electric</Code>, <Code>Ibadan Electric</Code>,{" "}
          <Code>Kaduna Electric</Code>, <Code>Jos Electric</Code>, <Code>Benin Electric</Code>, <Code>Yola Electric</Code>.
        </p>
        <SubSection title="GET /verify-electricity/:provider/:meterNumber">
          <p className="text-ink/60 font-dm text-sm">
            Confirms a meter is real and returns the account holder's name before you charge anyone — always verify first, and
            show the confirmed name to your own end user before they pay. Add <Code>?type=postpaid</Code> for a postpaid meter
            (defaults to prepaid).
          </p>
          <CodeBlock>{`GET ${BASE_URL}/verify-electricity/Ikeja%20Electric/12345678901
X-Api-Key: fk_sandbox_...

200 OK
{ "customerName": "FanFi Sandbox Tester", "address": "1 Sandbox Close, Lagos" }`}</CodeBlock>
        </SubSection>
        <SubSection title="POST /bill (electricity)">
          <CodeBlock>{`POST ${BASE_URL}/bill
X-Api-Key: fk_sandbox_...
Content-Type: application/json

{
  "billType": "electricity",
  "provider": "Ikeja Electric",
  "meterNumber": "12345678901",
  "meterType": "prepaid",       // or "postpaid"
  "amount": 2000,                // minimum 1,000
  "accountName": "Confirmed Name From Verify",   // optional, shown on your own receipt
  "simulate": "success"          // optional, sandbox only
}`}</CodeBlock>
          <CodeBlock>{`200 OK
{
  "success": true,
  "status": "processing",
  "requestId": "1785...",
  "reference": "BILL-1785...",
  "amountCharged": 2000,
  "electricityToken": null    // always null here — electricity is confirmed asynchronously
                               // (a few seconds later, not instantly), so the token isn't attached
                               // to the transaction yet at the moment this response comes back.
                               // Poll GET /transactions/:reference (or use a webhook) once
                               // status is "success" to retrieve electricityToken and
                               // electricityUnits — never guess or retry the purchase to get one.
}`}</CodeBlock>
        </SubSection>
      </Section>

      <Section id="cable" title="Cable TV">
        <p className="text-ink/60 font-dm text-sm">
          Valid <Code>provider</Code> values: <Code>DSTV</Code>, <Code>GOtv</Code>, <Code>StarTimes</Code>.
        </p>
        <SubSection title="GET /cable-plans/:provider">
          <CodeBlock>{`GET ${BASE_URL}/cable-plans/DSTV
X-Api-Key: fk_sandbox_...

200 OK
{ "plans": [ { "variationCode": "dstv-padi", "name": "DStv Padi", "amount": 4420 }, ... ] }`}</CodeBlock>
        </SubSection>
        <SubSection title="GET /verify-cable/:provider/:smartCardNumber">
          <CodeBlock>{`GET ${BASE_URL}/verify-cable/DSTV/1212121212
X-Api-Key: fk_sandbox_...

200 OK
{ "customerName": "FanFi Sandbox Tester" }`}</CodeBlock>
        </SubSection>
        <SubSection title="POST /bill (cable)">
          <CodeBlock>{`POST ${BASE_URL}/bill
X-Api-Key: fk_sandbox_...
Content-Type: application/json

{
  "billType": "cable",
  "provider": "DSTV",
  "smartCardNumber": "1212121212",
  "variationCode": "dstv-padi",   // from GET /cable-plans, never guessed
  "accountName": "Confirmed Name From Verify",
  "simulate": "success"           // optional, sandbox only
}`}</CodeBlock>
          <p className="text-ink/60 font-dm text-sm">
            Same response shape as electricity, minus <Code>electricityToken</Code>. <Code>amountCharged</Code> is the plan's
            real, server-resolved price — never send a client-side amount for cable.
          </p>
        </SubSection>
      </Section>

      <Section id="exam" title="WAEC & JAMB">
        <p className="text-ink/60 font-dm text-sm">
          JAMB pins here are generic e-PINs — no candidate Profile ID needed, unlike some other providers you may have used
          before.
        </p>
        <p className="text-ink/60 font-dm text-sm">
          <strong>JAMB is temporarily unavailable on live keys</strong> — our upstream provider has confirmed it isn't
          currently enabled on the live account, though it works in sandbox. <Code>GET /exam-plans</Code> on a live key
          returns WAEC only until that changes; no code on your side needs to change once it's enabled, the plan will
          simply start appearing.
        </p>
        <SubSection title="GET /exam-plans">
          <CodeBlock>{`GET ${BASE_URL}/exam-plans
X-Api-Key: fk_sandbox_...

200 OK
{
  "plans": [
    { "serviceID": "waec", "variationCode": "waecdirect", "name": "WASSCE/GCE", "amount": 920 },
    { "serviceID": "jamb", "variationCode": "utme-no-mock", "name": "UTME PIN (without mock)", "amount": 6220 },
    ...
  ]
}`}</CodeBlock>
        </SubSection>
        <SubSection title="POST /exam">
          <CodeBlock>{`POST ${BASE_URL}/exam
X-Api-Key: fk_sandbox_...
Content-Type: application/json

{
  "serviceID": "waec",         // "waec" or "jamb"
  "variationCode": "waecdirect",
  "simulate": "success"        // optional, sandbox only
}`}</CodeBlock>
          <CodeBlock>{`200 OK
{
  "success": true,
  "status": "processing",
  "requestId": "1785...",
  "reference": "EXAM-1785...",
  "pin": null,            // always null here, same reason as electricityToken above — resolves a
                          // few seconds later. Poll GET /transactions/:reference or use a webhook.
  "serialNumber": null,   // WAEC only; always null for JAMB
  "amountCharged": 920
}`}</CodeBlock>
        </SubSection>
      </Section>

      <Section id="transactions" title="Checking a Transaction">
        <p className="text-ink/60 font-dm text-sm">
          Every live purchase (and a sandbox one simulated as <Code>"pending"</Code>) comes back reporting{" "}
          <Code>"status": "processing"</Code>, not a final outcome — poll this endpoint with the <Code>reference</Code> from
          the purchase response to find out what actually happened, or configure a{" "}
          <a href="#webhooks" className="text-iris hover:underline">webhook</a> and skip polling entirely. This endpoint is
          always accurate regardless — a webhook delivery failing doesn't change what actually happened, only whether you
          heard about it proactively.
        </p>
        <CodeBlock>{`GET ${BASE_URL}/transactions/AIR-1785...
X-Api-Key: fk_sandbox_...

200 OK
{
  "reference": "AIR-1785...",
  "status": "successful",       // or "processing", "failed"
  "amount": 500,
  "createdAt": "2026-08-19T12:00:00.000Z",
  "pin": null,                  // WAEC/JAMB only — populated once status is "success"
  "serialNumber": null,         // WAEC only
  "electricityToken": null,     // electricity only — populated once status is "success"
  "electricityUnits": null      // electricity only, e.g. "46.9Kwh" — populated alongside the token
}`}</CodeBlock>
        <p className="text-ink/60 font-dm text-sm">
          Only returns transactions your own API key created — a reference from another developer's account, or one of your
          own personal purchases made directly on FanFi's own app, is indistinguishable from a <Code>404</Code>.
        </p>
      </Section>

      <Section id="webhooks" title="Webhooks">
        <p className="text-ink/60 font-dm text-sm">
          Configure a URL on your{" "}
          <Link to="/developer" className="text-iris hover:underline">Developer API</Link> page and FanFi POSTs a{" "}
          <Code>purchase.updated</Code> event to it the moment a purchase you made resolves — no polling required. Only
          developer-API purchases trigger this; there's nothing to configure for your own personal dashboard purchases.
        </p>
        <CodeBlock>{`POST https://yourapp.com/webhooks/fanfi
Content-Type: application/json
X-FanFi-Signature: 3f9a1b...   // HMAC-SHA256 of the raw body below, using your webhook secret

{
  "event": "purchase.updated",
  "reference": "AIR-1785...",
  "status": "success",
  "amount": 500,
  "timestamp": "2026-08-19T12:03:41.000Z"
}`}</CodeBlock>
        <p className="text-ink/60 font-dm text-sm">
          Verify <Code>X-FanFi-Signature</Code> before trusting a delivery — it's an HMAC-SHA256 of the exact raw request body,
          signed with the secret shown on your Developer API page (only after you save a webhook URL there for the first
          time).
        </p>
        <CodeBlock>{`// Node.js example
const crypto = require("crypto");
const expected = crypto.createHmac("sha256", YOUR_WEBHOOK_SECRET)
  .update(rawRequestBody) // the raw bytes, before you JSON.parse them
  .digest("hex");
if (expected !== req.headers["x-fanfi-signature"]) {
  return res.status(401).send("Invalid signature");
}`}</CodeBlock>
        <p className="text-ink/60 font-dm text-sm">
          If your endpoint doesn't respond with a <Code>2xx</Code> status, delivery is retried up to 5 times, backing off — 1
          minute, 5 minutes, 30 minutes, 2 hours, then 6 hours — before being marked permanently failed. You can see the
          outcome of every attempt (including raw HTTP status codes) on your Developer API page under Recent Deliveries.
          Regenerating your secret invalidates the old one immediately — update your verification code before doing so, not
          after.
        </p>
      </Section>

      <Section id="coming-later" title="Coming Later">
        <p className="text-ink/40 font-dm text-sm">
          Confirmed WAEC/JAMB pin recovery. Electricity token recovery (above) is resolved and confirmed directly with our
          upstream provider — an electricity purchase's token/units are attached to the transaction a few seconds after
          it resolves, retrievable via <a href="#transactions" className="text-iris hover:underline">GET /transactions/:reference</a> or
          a <a href="#webhooks" className="text-iris hover:underline">webhook</a> once status is <Code>"success"</Code>. The
          same retrieval path is wired up for WAEC/JAMB pins too, on the reasonable assumption it works the same way — but
          that specific case hasn't been independently confirmed the way electricity was. If a WAEC/JAMB purchase resolves
          successfully and <Code>pin</Code> still comes back null, that's the one open case worth reporting.
        </p>
      </Section>
    </div>
    <Footer />
    <BackToTop />
  </div>
);

export default DeveloperDocs;
