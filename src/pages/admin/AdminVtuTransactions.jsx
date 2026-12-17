import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AdminLayout from "../../components/AdminLayout";
import CursorPager from "../../components/CursorPager";
import { api } from "../../api";
import { formatNaira, formatDate, formatTime } from "../../utils/helpers";
import {
  FiAlertCircle, FiWifi, FiSmartphone, FiZap, FiTv, FiRefreshCw,
  FiClock, FiCheckCircle, FiXCircle, FiRotateCcw, FiLoader, FiBookOpen, FiRadio, FiAward,
} from "react-icons/fi";

const STATUS_TABS = [
  { value: "all", label: "All" },
  { value: "initiated", label: "Initiated" },
  { value: "pending", label: "Pending" },
  { value: "delivered", label: "Delivered" },
  { value: "failed", label: "Failed" },
  { value: "reversed", label: "Reversed" },
];

const TYPE_TABS = [
  { value: "all", label: "All types", icon: null },
  { value: "data", label: "Data", icon: FiWifi },
  { value: "airtime", label: "Airtime", icon: FiSmartphone },
  { value: "bill", label: "Bills", icon: FiZap },
  { value: "exam", label: "Exam Pins", icon: FiBookOpen },
  { value: "broadband", label: "Broadband", icon: FiRadio },
  { value: "betting", label: "Betting", icon: FiAward },
];

const STATUS_META = {
  initiated: { color: "text-ink/50 bg-surface border-line", icon: FiLoader, label: "Initiated" },
  pending: { color: "text-yellow-400 bg-yellow-500/10 border-yellow-500/25", icon: FiClock, label: "Pending" },
  delivered: { color: "text-iris bg-iris/10 border-iris/25", icon: FiCheckCircle, label: "Delivered" },
  failed: { color: "text-red-400 bg-red-500/10 border-red-500/25", icon: FiXCircle, label: "Failed" },
  reversed: { color: "text-orange-400 bg-orange-500/10 border-orange-500/25", icon: FiRotateCcw, label: "Reversed" },
};

const TYPE_ICON = { data: FiWifi, airtime: FiSmartphone, bill: FiZap, exam: FiBookOpen, broadband: FiRadio, betting: FiAward };

const StatusBadge = ({ status }) => {
  const meta = STATUS_META[status] || STATUS_META.initiated;
  const Icon = meta.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[11px] font-dm px-2.5 py-1 rounded-full border ${meta.color}`}>
      <Icon size={11} /> {meta.label}
    </span>
  );
};

const AdminVtuTransactions = () => {
  const [status, setStatus] = useState("all");
  const [type, setType] = useState("all");
  const [requests, setRequests] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [requeryingId, setRequeryingId] = useState(null);
  const [resolvingId, setResolvingId] = useState(null);

  const load = async (useCursor = null, opts = {}) => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get(`/admin/vtu-transactions?status=${status}&type=${type}${useCursor ? `&cursor=${useCursor}` : ""}`);
      setRequests(data.requests || []);
      setNextCursor(data.nextCursor || null);
      if (!opts.keepHistory) setHistory([]);
    } catch (err) {
      setError(err.message || "Failed to load VTU transactions.");
    }
    setLoading(false);
  };

  useEffect(() => { setCursor(null); load(null); }, [status, type]);

  const goNext = () => {
    if (!nextCursor) return;
    setHistory((h) => [...h, cursor]);
    setCursor(nextCursor);
    load(nextCursor, { keepHistory: true });
  };

  const goPrev = () => {
    const prev = history[history.length - 1] ?? null;
    setHistory((h) => h.slice(0, -1));
    setCursor(prev);
    load(prev, { keepHistory: true });
  };

  const requery = async (requestId) => {
    setRequeryingId(requestId);
    try {
      await api.post(`/admin/vtu-transactions/${requestId}/requery`, {});
      load(cursor, { keepHistory: true });
    } catch (err) {
      setError(err.message || "Requery failed.");
    }
    setRequeryingId(null);
  };

  // Betting top-ups TopUpHubb never confirmed: check the order in the
  // TopUpHubb dashboard first, then record what actually happened.
  const resolveBetting = async (r, action) => {
    const ok = window.confirm(action === "refund"
      ? `Refund ${formatNaira(r.amount)} to the customer's FanFi wallet? Only do this if TopUpHubb shows the top-up did NOT go through.`
      : "Mark this top-up as delivered? Only do this if TopUpHubb shows it went through.");
    if (!ok) return;
    setResolvingId(r.requestId);
    try {
      await api.post(`/admin/vtu-transactions/${r.requestId}/resolve`, { action });
      load(cursor, { keepHistory: true });
    } catch (err) {
      setError(err.message || "Couldn't resolve this transaction.");
    }
    setResolvingId(null);
  };

  const labelFor = (r) => {
    if (r.type === "data") return `${(r.network || "").toUpperCase()} Data · ${r.phone}`;
    if (r.type === "airtime") return `${(r.network || "").toUpperCase()} Airtime · ${r.phone}`;
    if (r.type === "bill") return `${r.provider || ""} ${r.billType || ""} · ${r.billersCode || ""}`;
    if (r.type === "exam") return `${r.examName || ""} Result Checker PIN`;
    if (r.type === "broadband") return `${(r.network || "").toUpperCase()} Broadband · ${r.phone}`;
    if (r.type === "betting") return `${r.company || ""} Betting · ${r.bettingUserId || ""}${r.accountName ? ` (${r.accountName})` : ""}`;
    return r.type;
  };

  return (
    <AdminLayout>
      <div className="p-5 lg:p-8 max-w-4xl">
        <div className="flex items-start justify-between mb-2">
          <div>
            <h1 className="font-syne font-bold text-ink text-2xl">VTU Transactions</h1>
            <p className="text-ink/40 font-dm text-sm mt-1">Data, airtime & bill purchase flow via Maskawasub</p>
          </div>
          <button
            onClick={() => load(cursor, { keepHistory: true })}
            disabled={loading}
            className="flex items-center gap-2 bg-surface border border-line hover:bg-surface text-ink/60 hover:text-ink font-dm text-xs px-3 py-2 rounded-xl transition-colors disabled:opacity-50"
          >
            <FiRefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
        </div>

        <div className="bg-surface border border-line rounded-xl px-4 py-3 mb-6 mt-4">
          <p className="text-ink/40 font-dm text-xs leading-relaxed">
            Flow: <span className="text-ink/70">initiated</span> (Maskawasub called) →{" "}
            <span className="text-yellow-400/80">pending</span> (still processing — cable/electricity commonly
            land here first, unlike airtime/data) →{" "}
            <span className="text-iris/80">delivered</span> or{" "}
            <span className="text-red-400/80">failed</span>/<span className="text-orange-400/80">reversed</span>{" "}
            (wallet auto-refunded). Maskawasub has no webhook — a background job checks every 5 minutes,
            Requery is for checking sooner.
          </p>
        </div>

        <div className="flex gap-2 mb-3 overflow-x-auto">
          {STATUS_TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setStatus(t.value)}
              className={`px-3.5 py-1.5 rounded-lg font-dm text-xs whitespace-nowrap border transition-colors ${
                status === t.value ? "bg-iris/15 text-iris border-iris/25" : "text-ink/50 border-line hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2 mb-6 overflow-x-auto">
          {TYPE_TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setType(t.value)}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg font-dm text-xs whitespace-nowrap border transition-colors ${
                type === t.value ? "bg-surface text-ink border-line" : "text-ink/40 border-line hover:text-ink/70"
              }`}
            >
              {t.icon && <t.icon size={12} />} {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mb-6 flex items-start gap-3">
            <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" size={16} />
            <div>
              <p className="text-red-400 font-dm text-sm">{error}</p>
              <p className="text-ink/30 font-dm text-xs mt-1">
                Expected endpoint: <code>GET /api/admin/vtu-transactions</code>. See <code>ADMIN_SETUP.md</code>.
              </p>
            </div>
          </div>
        )}

        {loading ? (
          <div className="card-flat p-8 text-center text-ink/35 font-dm text-sm">Loading...</div>
        ) : requests.length === 0 ? (
          <div className="card-flat p-10 text-center">
            <FiWifi className="text-ink/20 mx-auto mb-3" size={28} />
            <p className="text-ink/40 font-dm text-sm">No matching VTU transactions.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {requests.map((r) => {
              const TypeIcon = TYPE_ICON[r.type] || FiWifi;
              return (
                <div key={r.id} className="card-flat p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3 mb-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-surface border border-line flex items-center justify-center shrink-0">
                        <TypeIcon size={14} className="text-ink/60" />
                      </div>
                      <div className="min-w-0">
                        <Link to={`/admin/users/${r.uid}`} className="text-ink font-dm text-sm font-medium hover:text-iris truncate block">
                          {labelFor(r)}
                        </Link>
                        <p className="text-ink/35 font-dm text-xs truncate">
                          {r.createdAt ? `${formatDate(r.createdAt)} ${formatTime(r.createdAt)}` : "—"} · req {r.requestId}
                        </p>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-ink font-syne font-semibold text-sm">{formatNaira(r.amount)}</p>
                      <StatusBadge status={r.status} />
                    </div>
                  </div>
                  {r.reason && <p className="text-red-400/70 font-dm text-xs mt-1">{r.reason}</p>}
                  {r.type === "exam" && r.pin && (
                    <p className="text-iris font-dm text-xs mt-1 tracking-wide">PIN: {r.pin}</p>
                  )}
                  {r.type === "betting" && r.status === "initiated" && (
                    <div className="mt-3">
                      <p className="text-yellow-400/80 font-dm text-xs mb-2">
                        Unconfirmed: TopUpHubb didn't answer. Check this order in your TopUpHubb dashboard, then:
                      </p>
                      <div className="flex gap-2">
                        <button onClick={() => resolveBetting(r, "delivered")} disabled={resolvingId === r.requestId}
                          className="flex items-center gap-1.5 bg-iris/10 border border-iris/25 text-iris font-dm text-xs px-3 py-1.5 rounded-lg disabled:opacity-50">
                          <FiCheckCircle size={12} /> Mark delivered
                        </button>
                        <button onClick={() => resolveBetting(r, "refund")} disabled={resolvingId === r.requestId}
                          className="flex items-center gap-1.5 bg-red-500/10 border border-red-500/25 text-red-400 font-dm text-xs px-3 py-1.5 rounded-lg disabled:opacity-50">
                          <FiRotateCcw size={12} /> Refund customer
                        </button>
                      </div>
                    </div>
                  )}
                  {r.type !== "betting" && (r.status === "pending" || r.status === "initiated") && (
                    <button
                      onClick={() => requery(r.requestId)}
                      disabled={requeryingId === r.requestId}
                      className="mt-3 flex items-center gap-1.5 bg-surface border border-line hover:bg-surface text-ink/60 hover:text-ink font-dm text-xs px-3 py-1.5 rounded-lg disabled:opacity-50"
                    >
                      <FiRefreshCw size={12} className={requeryingId === r.requestId ? "animate-spin" : ""} />
                      {requeryingId === r.requestId ? "Checking..." : "Requery"}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <CursorPager canPrev={history.length > 0} canNext={!!nextCursor} onPrev={goPrev} onNext={goNext} loading={loading} />
      </div>
    </AdminLayout>
  );
};

export default AdminVtuTransactions;
