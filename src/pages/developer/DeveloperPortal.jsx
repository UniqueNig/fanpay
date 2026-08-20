import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import DashboardLayout from "../../components/DashboardLayout";
import ConfirmModal from "../../components/ConfirmModal";
import CursorPager from "../../components/CursorPager";
import { useAuth } from "../../context/AuthContext";
import { useToast } from "../../context/ToastContext";
import { api } from "../../api";
import { formatNaira, formatDate } from "../../utils/helpers";
import { FiCode, FiCopy, FiCheck, FiPlusCircle, FiTrash2, FiAlertCircle, FiBook, FiGlobe, FiSend } from "react-icons/fi";

// Register, generate/revoke sandbox and live API keys, see your own wallet
// balance. Sandbox keys work immediately; live keys need a website URL on
// file AND admin approval (DeveloperAccount.status, see the admin
// Developer Platform page) before they'll actually authorize a purchase —
// see middleware/requireApiKey.js. Live purchases debit this same wallet
// balance directly — no separate API balance — so what's shown here is
// exactly what a live /api/v1/airtime or /api/v1/data call can spend, at
// the same apiPrice rate this account also gets on its own dashboard
// purchases once approved (services/developerPricing.js).
const DeveloperPortal = () => {
  const { userData } = useAuth();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [developer, setDeveloper] = useState(null);
  const [keys, setKeys] = useState([]);
  const [error, setError] = useState("");
  const [registering, setRegistering] = useState(false);

  const [websiteUrl, setWebsiteUrl] = useState("");
  const [savingWebsite, setSavingWebsite] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [keyName, setKeyName] = useState("");
  const [environment, setEnvironment] = useState("sandbox");
  const [creating, setCreating] = useState(false);

  const [revealedKey, setRevealedKey] = useState(null);
  const [copied, setCopied] = useState(false);

  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revoking, setRevoking] = useState(false);

  const [resettingSandbox, setResettingSandbox] = useState(false);

  const [webhookUrl, setWebhookUrl] = useState("");
  const [savingWebhook, setSavingWebhook] = useState(false);
  const [regeneratingSecret, setRegeneratingSecret] = useState(false);
  const [disablingWebhook, setDisablingWebhook] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);

  const [deliveries, setDeliveries] = useState([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(true);
  const [deliveriesCursor, setDeliveriesCursor] = useState(null);
  const [deliveriesNextCursor, setDeliveriesNextCursor] = useState(null);
  const [deliveriesHistory, setDeliveriesHistory] = useState([]);

  const loadDeliveries = async (useCursor = null, opts = {}) => {
    setDeliveriesLoading(true);
    try {
      const params = new URLSearchParams();
      if (useCursor) params.set("cursor", useCursor);
      const data = await api.get(`/developer/webhook-deliveries?${params.toString()}`);
      setDeliveries(data.deliveries || []);
      setDeliveriesNextCursor(data.nextCursor || null);
      if (!opts.keepHistory) setDeliveriesHistory([]);
    } catch {
      // Secondary data — a failed load here shouldn't block the rest of the page.
    }
    setDeliveriesLoading(false);
  };

  const deliveriesGoNext = () => {
    if (!deliveriesNextCursor) return;
    setDeliveriesHistory((h) => [...h, deliveriesCursor]);
    setDeliveriesCursor(deliveriesNextCursor);
    loadDeliveries(deliveriesNextCursor, { keepHistory: true });
  };
  const deliveriesGoPrev = () => {
    const prev = deliveriesHistory[deliveriesHistory.length - 1] ?? null;
    setDeliveriesHistory((h) => h.slice(0, -1));
    setDeliveriesCursor(prev);
    loadDeliveries(prev, { keepHistory: true });
  };

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get("/developer/account");
      setDeveloper(data.developer);
      setWebsiteUrl(data.developer?.websiteUrl || "");
      setWebhookUrl(data.developer?.webhookUrl || "");
      setKeys(data.keys || []);
      if (data.developer) loadDeliveries(null);
    } catch (err) {
      if (err.message?.includes("Not registered")) {
        setDeveloper(null);
      } else {
        setError(err.message || "Could not load your developer account.");
      }
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const handleRegister = async () => {
    setRegistering(true);
    setError("");
    try {
      await api.post("/developer/register", {});
      await load();
    } catch (err) {
      setError(err.message || "Could not register. Try again.");
    }
    setRegistering(false);
  };

  const handleSaveWebsite = async (e) => {
    e.preventDefault();
    setSavingWebsite(true);
    setError("");
    try {
      await api.post("/developer/website", { websiteUrl: websiteUrl.trim() });
      showToast("Website saved.", "success");
      await load();
    } catch (err) {
      setError(err.message || "Could not save website. Check the URL and try again.");
    }
    setSavingWebsite(false);
  };

  const handleCreateKey = async (e) => {
    e.preventDefault();
    setCreating(true);
    setError("");
    try {
      const result = await api.post("/developer/keys", { name: keyName.trim(), environment });
      setRevealedKey(result.key);
      setKeyName("");
      setShowCreate(false);
      await load();
    } catch (err) {
      setError(err.message || "Could not generate a key. Try again.");
    }
    setCreating(false);
  };

  const handleRevoke = async () => {
    setRevoking(true);
    try {
      await api.post(`/developer/keys/${revokeTarget}/revoke`, {});
      setRevokeTarget(null);
      showToast("API key revoked.", "success");
      await load();
    } catch (err) {
      setError(err.message || "Could not revoke this key.");
    }
    setRevoking(false);
  };

  const handleResetSandbox = async () => {
    setResettingSandbox(true);
    setError("");
    try {
      await api.post("/developer/sandbox/reset", {});
      showToast("Sandbox balance reset to ₦500,000.", "success");
      await load();
    } catch (err) {
      setError(err.message || "Could not reset sandbox balance.");
    }
    setResettingSandbox(false);
  };

  const handleSaveWebhook = async (e) => {
    e.preventDefault();
    setSavingWebhook(true);
    setError("");
    try {
      await api.post("/developer/webhook", { webhookUrl: webhookUrl.trim() });
      showToast("Webhook URL saved.", "success");
      await load();
    } catch (err) {
      setError(err.message || "Could not save webhook URL. Check the URL and try again.");
    }
    setSavingWebhook(false);
  };

  const handleRegenerateSecret = async () => {
    setRegeneratingSecret(true);
    try {
      await api.post("/developer/webhook/regenerate-secret", {});
      showToast("Secret regenerated — update your verification code with the new value.", "success");
      await load();
    } catch (err) {
      setError(err.message || "Could not regenerate the secret.");
    }
    setRegeneratingSecret(false);
  };

  const handleDisableWebhook = async () => {
    setDisablingWebhook(true);
    try {
      await api.post("/developer/webhook/disable", {});
      showToast("Webhook disabled.", "success");
      setWebhookUrl("");
      await load();
    } catch (err) {
      setError(err.message || "Could not disable the webhook.");
    }
    setDisablingWebhook(false);
  };

  const handleCopySecret = () => {
    navigator.clipboard.writeText(developer.webhookSecret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 1500);
  };

  const handleCopy = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="p-5 lg:p-8 max-w-3xl">
          <div className="card-flat p-8 h-40 animate-pulse" />
        </div>
      </DashboardLayout>
    );
  }

  const hasWebsite = !!developer?.websiteUrl;

  return (
    <DashboardLayout>
      <div className="p-5 lg:p-8 max-w-3xl">
        <div className="mb-7 flex items-start justify-between gap-3">
          <div>
            <h1 className="font-syne font-bold text-ink text-2xl">Developer API</h1>
            <p className="text-ink/40 font-dm text-sm mt-1">Sandbox and live API keys for the FanFi purchase API</p>
          </div>
          <Link to="/developer/docs" className="btn-outline-iris !w-auto px-4 py-2 text-xs flex items-center gap-2 shrink-0">
            <FiBook size={13} /> Docs
          </Link>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mb-5 flex items-start gap-3">
            <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" size={16} />
            <p className="text-red-400 font-dm text-sm">{error}</p>
          </div>
        )}

        {!developer ? (
          <div className="card-flat p-10 flex flex-col items-center text-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-iris/15 flex items-center justify-center">
              <FiCode size={24} className="text-iris" />
            </div>
            <div>
              <h2 className="font-syne font-bold text-ink text-lg mb-1">Become a Developer</h2>
              <p className="text-ink/50 font-dm text-sm max-w-sm">
                Register to get sandbox API keys instantly — call airtime and data purchase
                endpoints programmatically without spending real money.
              </p>
            </div>
            <button onClick={handleRegister} disabled={registering} className="btn-iris disabled:opacity-60">
              {registering ? "Registering..." : "Register as a Developer"}
            </button>
          </div>
        ) : (
          <>
            <div className="grid sm:grid-cols-3 gap-4 mb-4">
              <div className="card-flat p-5">
                <p className="text-ink/35 font-dm text-[11px] uppercase mb-1">Account Status</p>
                <p className={`font-syne font-bold text-lg capitalize ${developer.status === "approved" ? "text-iris" : "text-ink"}`}>
                  {developer.status}
                </p>
                {developer.status !== "approved" && (
                  <p className="text-ink/35 font-dm text-xs mt-1">
                    Sandbox keys work now. Live keys need a website on file and admin approval.
                  </p>
                )}
              </div>
              <div className="card-flat p-5">
                <p className="text-ink/35 font-dm text-[11px] uppercase mb-1">Wallet Balance (live purchases)</p>
                <p className="font-syne font-bold text-lg text-ink">{formatNaira(userData?.balance || 0)}</p>
                <p className="text-ink/30 font-dm text-[11px] mt-1">Same balance as your FanFi wallet — no separate top-up needed.</p>
              </div>
              <div className="card-flat p-5">
                <p className="text-ink/35 font-dm text-[11px] uppercase mb-1">Sandbox Balance</p>
                <p className="font-syne font-bold text-lg text-gold">{formatNaira(developer.sandboxBalance ?? 500000)}</p>
                <button
                  onClick={handleResetSandbox}
                  disabled={resettingSandbox}
                  className="text-iris hover:text-iris/80 font-dm text-[11px] mt-1 disabled:opacity-60"
                >
                  {resettingSandbox ? "Resetting..." : "Reset to ₦500,000 →"}
                </button>
              </div>
            </div>

            <form onSubmit={handleSaveWebsite} className="card-flat p-5 mb-6">
              <label className="text-ink/80 font-dm text-sm font-medium mb-2 flex items-center gap-2">
                <FiGlobe size={14} className="text-ink/40" /> Website
              </label>
              <p className="text-ink/35 font-dm text-xs mb-3">
                Required before you can request live API access — this is what we review before approving real spend.
              </p>
              <div className="flex flex-col xs:flex-row gap-2">
                <input
                  type="url"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://yourapp.com"
                  className="input-field-light text-sm flex-1"
                  required
                />
                <button type="submit" disabled={savingWebsite} className="btn-outline-iris !w-auto px-5 disabled:opacity-60">
                  {savingWebsite ? "Saving..." : "Save"}
                </button>
              </div>
            </form>

            <div className="flex items-center justify-between mb-4">
              <h2 className="font-syne font-semibold text-ink text-base">API Keys</h2>
              <button onClick={() => setShowCreate(!showCreate)} className="btn-outline-iris !w-auto px-4 py-2 text-xs flex items-center gap-2">
                <FiPlusCircle size={13} /> New Key
              </button>
            </div>

            {showCreate && (
              <form onSubmit={handleCreateKey} className="card-flat p-4 mb-4 flex flex-col gap-3">
                <input
                  value={keyName}
                  onChange={(e) => setKeyName(e.target.value)}
                  placeholder="Key name (e.g. Production backend)"
                  className="input-field-light text-sm"
                />
                <div className="flex gap-2">
                  {["sandbox", "live"].map((env) => (
                    <button
                      key={env}
                      type="button"
                      disabled={env === "live" && !hasWebsite}
                      onClick={() => setEnvironment(env)}
                      title={env === "live" && !hasWebsite ? "Add your website above first" : undefined}
                      className={`flex-1 py-2.5 rounded-xl font-dm text-sm font-semibold capitalize border transition-all disabled:opacity-40 disabled:cursor-not-allowed ${
                        environment === env ? "bg-iris/15 border-iris/40 text-iris" : "bg-surface border-line text-ink/60"
                      }`}
                    >
                      {env}
                    </button>
                  ))}
                </div>
                {environment === "live" && !hasWebsite && (
                  <p className="text-yellow-500 font-dm text-xs">Add your website above before generating a live key.</p>
                )}
                <button type="submit" disabled={creating || (environment === "live" && !hasWebsite)} className="btn-iris disabled:opacity-60">
                  {creating ? "Generating..." : "Generate Key"}
                </button>
              </form>
            )}

            {keys.length === 0 ? (
              <div className="card-flat p-8 text-center text-ink/35 font-dm text-sm">No API keys yet.</div>
            ) : (
              <div className="card-flat overflow-hidden">
                {keys.map((k, i) => {
                  const awaitingApproval = k.environment === "live" && k.status === "active" && developer.status !== "approved";
                  return (
                    <div key={k.id} className={`flex items-center justify-between gap-3 p-4 ${i < keys.length - 1 ? "border-b border-line" : ""} ${k.status === "revoked" ? "opacity-50" : ""}`}>
                      <div className="min-w-0">
                        <p className="text-ink font-dm text-sm font-medium truncate">{k.name || "Unnamed key"}</p>
                        <p className="text-ink/35 font-mono text-xs">{k.keyPrefix}</p>
                        <p className={`font-dm text-[11px] mt-0.5 capitalize ${awaitingApproval ? "text-yellow-500" : "text-ink/30"}`}>
                          {k.environment} · {awaitingApproval ? "active, awaiting approval" : k.status}
                        </p>
                      </div>
                      {k.status === "active" && (
                        <button onClick={() => setRevokeTarget(k.id)} className="text-ink/40 hover:text-red-400 shrink-0" title="Revoke">
                          <FiTrash2 size={15} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-between mb-4 mt-8">
              <h2 className="font-syne font-semibold text-ink text-base">Webhooks</h2>
            </div>
            <form onSubmit={handleSaveWebhook} className="card-flat p-5 mb-4">
              <p className="text-ink/35 font-dm text-xs mb-3">
                Get notified the moment a purchase resolves, instead of polling <code>GET /transactions/:reference</code>.
              </p>
              <div className="flex flex-col xs:flex-row gap-2">
                <input
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://yourapp.com/webhooks/fanfi"
                  className="input-field-light text-sm flex-1"
                />
                <button type="submit" disabled={savingWebhook || !webhookUrl.trim()} className="btn-outline-iris !w-auto px-5 disabled:opacity-60">
                  {savingWebhook ? "Saving..." : "Save"}
                </button>
              </div>

              {developer.webhookUrl && (
                <div className="flex flex-col gap-2 pt-4 mt-4 border-t border-line">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-ink/60 font-dm text-xs">Signing secret</p>
                    <div className="flex items-center gap-3">
                      <button type="button" onClick={() => setShowSecret((s) => !s)} className="text-iris font-dm text-xs hover:underline">
                        {showSecret ? "Hide" : "Show"}
                      </button>
                      <button type="button" onClick={handleCopySecret} className="text-iris">
                        {copiedSecret ? <FiCheck size={13} /> : <FiCopy size={13} />}
                      </button>
                    </div>
                  </div>
                  <p className="bg-surface border border-line rounded-lg px-3 py-2 font-mono text-xs text-ink/70 break-all">
                    {showSecret ? developer.webhookSecret : "•".repeat(43)}
                  </p>
                  <p className="text-ink/30 font-dm text-[11px]">
                    Every delivery is signed — verify the <code>X-FanFi-Signature</code> header as an HMAC-SHA256 of the raw request body using this secret before trusting it.
                  </p>
                  <div className="flex gap-4 mt-1">
                    <button type="button" onClick={handleRegenerateSecret} disabled={regeneratingSecret} className="text-ink/50 hover:text-ink font-dm text-xs disabled:opacity-60">
                      {regeneratingSecret ? "Regenerating..." : "Regenerate secret"}
                    </button>
                    <button type="button" onClick={handleDisableWebhook} disabled={disablingWebhook} className="text-red-400 hover:text-red-300 font-dm text-xs disabled:opacity-60">
                      {disablingWebhook ? "Disabling..." : "Disable webhook"}
                    </button>
                  </div>
                </div>
              )}
            </form>

            {developer.webhookUrl && (
              <div className="mb-6">
                <p className="text-ink/60 font-dm text-xs font-medium mb-2 flex items-center gap-1.5">
                  <FiSend size={12} /> Recent Deliveries
                </p>
                {deliveriesLoading ? (
                  <div className="card-flat p-6 text-center text-ink/35 font-dm text-xs">Loading...</div>
                ) : deliveries.length === 0 ? (
                  <div className="card-flat p-6 text-center text-ink/35 font-dm text-xs">
                    No deliveries yet — they'll show up here once a purchase resolves.
                  </div>
                ) : (
                  <div className="card-flat overflow-hidden">
                    {deliveries.map((d, i) => (
                      <div key={d.id} className={`flex items-center justify-between px-4 py-3 ${i < deliveries.length - 1 ? "border-b border-line" : ""}`}>
                        <div className="min-w-0">
                          <p className="text-ink font-dm text-xs font-medium truncate">{d.reference}</p>
                          <p className="text-ink/35 font-dm text-[11px]">
                            {formatDate(d.createdAt)} · {d.attempts} attempt{d.attempts === 1 ? "" : "s"}
                            {d.lastStatusCode ? ` · HTTP ${d.lastStatusCode}` : ""}
                          </p>
                        </div>
                        <span
                          className={`text-[10px] font-dm px-2 py-0.5 rounded-full border shrink-0 capitalize ${
                            d.status === "delivered"
                              ? "bg-iris/15 text-iris border-iris/25"
                              : d.status === "pending"
                              ? "bg-yellow-500/10 text-yellow-500 border-yellow-500/25"
                              : "bg-red-500/10 text-red-400 border-red-500/25"
                          }`}
                        >
                          {d.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <CursorPager
                  canPrev={deliveriesHistory.length > 0}
                  canNext={!!deliveriesNextCursor}
                  onPrev={deliveriesGoPrev}
                  onNext={deliveriesGoNext}
                  loading={deliveriesLoading}
                />
              </div>
            )}
          </>
        )}

        {revealedKey && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm" onClick={() => setRevealedKey(null)}>
            <div className="w-full max-w-md bg-panel border border-line rounded-2xl p-6" onClick={(e) => e.stopPropagation()}>
              <h3 className="font-syne font-bold text-ink text-base mb-2">Save this key now</h3>
              <p className="text-ink/50 font-dm text-xs mb-4">
                This is the only time it's shown in full. Store it somewhere safe — you can't view it again.
              </p>
              <div className="bg-surface border border-line rounded-xl px-4 py-3 flex items-center justify-between gap-3 mb-5">
                <p className="text-ink font-mono text-xs break-all">{revealedKey}</p>
                <button onClick={() => handleCopy(revealedKey)} className="text-iris shrink-0">
                  {copied ? <FiCheck size={16} /> : <FiCopy size={16} />}
                </button>
              </div>
              <button onClick={() => setRevealedKey(null)} className="btn-iris w-full">Done</button>
            </div>
          </div>
        )}

        <ConfirmModal
          open={!!revokeTarget}
          title="Revoke this API key?"
          message="Any app using this key will immediately stop being able to make purchases. This can't be undone."
          confirmLabel="Revoke"
          danger
          submitting={revoking}
          onConfirm={handleRevoke}
          onCancel={() => setRevokeTarget(null)}
        />
      </div>
    </DashboardLayout>
  );
};

export default DeveloperPortal;
