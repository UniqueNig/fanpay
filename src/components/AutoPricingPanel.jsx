import { useEffect, useState } from "react";
import { FiZap, FiPlus, FiTrash2, FiRefreshCw, FiChevronDown, FiChevronUp, FiAlertCircle } from "react-icons/fi";
import { api } from "../api";

// Admin controls for rule-based pricing (server/src/services/pricingRules.js)
// and the hourly provider price sync (server/src/services/priceSync.js).
const NETWORK_OPTIONS = ["*", "mtn", "airtel", "glo", "9mobile"];
const SUMMARY_LABELS = {
  lossPrevented: "Raised to stop a loss",
  held: "Price drops waiting for approval",
  added: "New plans added",
  removed: "Hidden (provider removed)",
  reactivated: "Shown again",
  costChanged: "Cost changes applied",
  repriced: "Selling prices updated",
  errors: "Couldn't check",
};

// "Last checked 13:17 · everything matches" — proves the hourly job is alive
// even when it had nothing to change. Older than ~2 hours means it stalled.
function describeStatus(status) {
  if (!status?.lastRunAt) return { text: "Not checked yet: the first automatic check runs at 17 minutes past the hour.", tone: "muted" };
  const at = new Date(status.lastRunAt);
  const sameDay = at.toDateString() === new Date().toDateString();
  const when = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + (sameDay ? "" : ` on ${at.toLocaleDateString()}`);
  const stale = Date.now() - at.getTime() > 2.5 * 60 * 60 * 1000;
  if (status.errorCount) return { text: `Last checked ${when} · ${status.errorCount} problem${status.errorCount === 1 ? "" : "s"}: ${status.firstError}`, tone: "bad" };
  if (stale) return { text: `Last checked ${when}, over 2 hours ago. The hourly check may have stopped.`, tone: "bad" };
  return {
    text: `Last checked ${when} · ${status.changes ? `${status.changes} update${status.changes === 1 ? "" : "s"} applied` : "everything matches"}`,
    tone: "good",
  };
}

// Same rounding as the server, for the live "N1,000 sells for" hint.
const tidy = (n) => {
  const step = n < 1000 ? 5 : n < 10000 ? 10 : 50;
  return Math.ceil((n - 1e-9) / step) * step;
};

const AutoPricingPanel = ({ onSynced }) => {
  const [open, setOpen] = useState(false);
  const [config, setConfig] = useState(null);
  const [status, setStatus] = useState(null);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(null); // "preview" | "sync" | null
  const [result, setResult] = useState(null);
  const [expanded, setExpanded] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadConfig = () =>
    api.get("/admin/product-prices/auto-pricing")
      .then((d) => { setConfig(d.autoPricing); setStatus(d.status); })
      .catch((err) => setError(err.message));

  useEffect(() => { loadConfig(); }, []);

  const update = (patch) => setConfig((c) => ({ ...c, ...patch }));
  const updateRule = (i, patch) => setConfig((c) => ({ ...c, rules: c.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));

  const save = async () => {
    setSaving(true); setError(""); setNotice("");
    try {
      const d = await api.patch("/admin/product-prices/auto-pricing", {
        enabled: config.enabled,
        minProfit: Number(config.minProfit),
        holdDropPercent: Number(config.holdDropPercent),
        rules: config.rules.map((r) => ({ ...r, percent: Number(r.percent) })),
      });
      setConfig(d.autoPricing);
      setNotice("Rules saved. Run a sync to apply them to every plan now, or wait for the hourly sync.");
    } catch (err) { setError(err.message); }
    setSaving(false);
  };

  const sync = async (dryRun) => {
    setSyncing(dryRun ? "preview" : "sync"); setError(""); setNotice(""); setResult(null);
    try {
      const d = await api.post("/admin/product-prices/sync", { dryRun });
      if (d.skipped) setNotice(d.reason);
      else {
        setResult(d);
        if (!dryRun) { onSynced?.(); loadConfig(); }
      }
    } catch (err) { setError(err.message); }
    setSyncing(null);
  };

  return (
    <div className="card-flat mb-6 overflow-hidden">
      <button type="button" onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between gap-3 p-4 text-left">
        <div className="flex items-center gap-3">
          <span className="w-9 h-9 rounded-xl bg-iris/15 border border-iris/25 flex items-center justify-center shrink-0">
            <FiZap className="text-iris" size={16} />
          </span>
          <div>
            <p className="text-ink font-dm text-sm font-semibold">Automatic pricing</p>
            <p className="text-ink/40 font-dm text-xs">
              {config == null ? "Loading..." : config.enabled
                ? "On: data and broadband follow your margin rules; prices are checked against Maskawasub and Setsub every hour."
                : "Off: prices only change when you edit them."}
            </p>
            {config?.enabled && (() => {
              const s = describeStatus(status);
              return (
                <p className={`font-dm text-[11px] mt-0.5 ${s.tone === "good" ? "text-emerald-500" : s.tone === "bad" ? "text-amber-500" : "text-ink/35"}`}>
                  {s.tone === "good" ? "● " : s.tone === "bad" ? "▲ " : ""}{s.text}
                </p>
              );
            })()}
          </div>
        </div>
        {open ? <FiChevronUp className="text-ink/40 shrink-0" /> : <FiChevronDown className="text-ink/40 shrink-0" />}
      </button>

      {open && config && (
        <div className="border-t border-line p-4 flex flex-col gap-5">
          {error && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2 flex items-center gap-2">
              <FiAlertCircle className="text-red-400 shrink-0" size={14} />
              <p className="text-red-400 font-dm text-xs">{error}</p>
            </div>
          )}
          {notice && <p className="text-iris font-dm text-xs">{notice}</p>}

          <div className="grid sm:grid-cols-3 gap-3">
            <label className="flex items-center gap-2 font-dm text-sm text-ink cursor-pointer">
              <input type="checkbox" checked={config.enabled} onChange={(e) => update({ enabled: e.target.checked })} className="accent-[rgb(var(--fp-iris))]" />
              Automatic pricing on
            </label>
            <div>
              <label className="text-ink/40 font-dm text-[11px] mb-1 block">Minimum profit per plan (₦)</label>
              <input type="number" min="0" value={config.minProfit} onChange={(e) => update({ minProfit: e.target.value })} className="input-field-light !py-2 text-sm" />
            </div>
            <div>
              <label className="text-ink/40 font-dm text-[11px] mb-1 block">Hold cost drops bigger than (%)</label>
              <input type="number" min="1" max="100" value={config.holdDropPercent} onChange={(e) => update({ holdDropPercent: e.target.value })} className="input-field-light !py-2 text-sm" />
            </div>
          </div>

          <div>
            <p className="text-ink/50 font-dm text-xs font-semibold uppercase tracking-wider mb-2">Margin rules</p>
            <p className="text-ink/35 font-dm text-[11px] mb-3">
              The most specific rule wins: a network + plan type rule beats an "any network" rule, which beats
              the "*" catch-all. Plan type is the label in brackets, e.g. SME, GIFTING, CORPORATE GIFTING, DATA AWOOF.
            </p>
            <div className="flex flex-col gap-2">
              {config.rules.map((rule, i) => {
                const pct = Number(rule.percent) || 0;
                const example = tidy(Math.max(1000 * (1 + pct / 100), 1000 + (Number(config.minProfit) || 0)));
                return (
                  <div key={i} className="flex flex-wrap items-end gap-2 bg-surface border border-line rounded-xl p-2.5">
                    <div>
                      <label className="text-ink/40 font-dm text-[10px] mb-1 block">Category</label>
                      <select value={rule.category} onChange={(e) => updateRule(i, { category: e.target.value })} className="input-field-light !py-1.5 text-sm w-28">
                        <option value="data">Data</option>
                        <option value="broadband">Broadband</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-ink/40 font-dm text-[10px] mb-1 block">Network</label>
                      <select value={rule.network} onChange={(e) => updateRule(i, { network: e.target.value })} className="input-field-light !py-1.5 text-sm w-28">
                        {NETWORK_OPTIONS.map((n) => <option key={n} value={n}>{n === "*" ? "Any" : n.toUpperCase()}</option>)}
                      </select>
                    </div>
                    <div className="flex-1 min-w-[140px]">
                      <label className="text-ink/40 font-dm text-[10px] mb-1 block">Plan type (* = any)</label>
                      <input value={rule.planType} onChange={(e) => updateRule(i, { planType: e.target.value })} className="input-field-light !py-1.5 text-sm uppercase" />
                    </div>
                    <div>
                      <label className="text-ink/40 font-dm text-[10px] mb-1 block">Margin %</label>
                      <input type="number" step="0.1" min="0" value={rule.percent} onChange={(e) => updateRule(i, { percent: e.target.value })} className="input-field-light !py-1.5 text-sm w-20" />
                    </div>
                    <p className="text-ink/35 font-dm text-[11px] pb-2 w-32">₦1,000 sells for ₦{example.toLocaleString()}</p>
                    <button type="button" onClick={() => setConfig((c) => ({ ...c, rules: c.rules.filter((_, j) => j !== i) }))}
                      className="p-2 mb-0.5 rounded-lg border border-line text-ink/40 hover:text-red-400 hover:border-red-400/30" title="Remove rule">
                      <FiTrash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
            <button type="button" onClick={() => setConfig((c) => ({ ...c, rules: [...c.rules, { category: "data", network: "*", planType: "*", percent: 6 }] }))}
              className="mt-2 inline-flex items-center gap-1.5 text-iris font-dm text-xs hover:underline">
              <FiPlus size={12} /> Add rule
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={save} disabled={saving} className="btn-iris !w-auto px-5 disabled:opacity-60">
              {saving ? "Saving..." : "Save rules"}
            </button>
            <button type="button" onClick={() => sync(true)} disabled={!!syncing}
              className="font-dm text-sm font-medium text-ink border border-line rounded-xl px-4 py-2.5 hover:bg-iris/10 disabled:opacity-60">
              {syncing === "preview" ? "Checking..." : "Preview changes"}
            </button>
            <button type="button" onClick={() => sync(false)} disabled={!!syncing}
              className="inline-flex items-center gap-1.5 font-dm text-sm font-medium text-iris border border-iris/30 rounded-xl px-4 py-2.5 hover:bg-iris/10 disabled:opacity-60">
              <FiRefreshCw size={13} className={syncing === "sync" ? "animate-spin" : ""} /> {syncing === "sync" ? "Syncing..." : "Sync now"}
            </button>
          </div>

          {result && (
            <div className="bg-surface border border-line rounded-xl p-3">
              <p className="text-ink font-dm text-sm font-medium mb-2">
                {result.dryRun ? "Preview: nothing saved yet" : "Sync complete"} · {result.changes} change{result.changes === 1 ? "" : "s"}
              </p>
              {Object.entries(SUMMARY_LABELS).filter(([k]) => result.summary[k]?.length).map(([k, label]) => (
                <div key={k} className="border-t border-line first:border-t-0">
                  <button type="button" onClick={() => setExpanded(expanded === k ? null : k)} className="w-full flex justify-between py-1.5 font-dm text-xs text-ink/70 hover:text-ink">
                    <span>{label}</span><span>{result.summary[k].length} {expanded === k ? "▲" : "▼"}</span>
                  </button>
                  {expanded === k && (
                    <ul className="max-h-60 overflow-y-auto pb-2 text-ink/50 font-dm text-[11px] flex flex-col gap-0.5">
                      {result.summary[k].map((line, j) => <li key={j}>{line}</li>)}
                    </ul>
                  )}
                </div>
              ))}
              {result.changes === 0 && <p className="text-ink/40 font-dm text-xs">Everything already matches the providers and your rules.</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default AutoPricingPanel;
