import React, { useEffect, useState } from "react";
import AdminLayout from "../../components/AdminLayout";
import CursorPager from "../../components/CursorPager";
import { api } from "../../api";
import { formatDate, formatTime } from "../../utils/helpers";
import { FiAlertCircle, FiTerminal, FiAlertTriangle, FiInfo } from "react-icons/fi";

const LEVEL_STYLE = {
  error: { color: "text-red-400", icon: FiAlertTriangle },
  warn: { color: "text-yellow-400", icon: FiAlertTriangle },
  info: { color: "text-ink/50", icon: FiInfo },
};

// Matches the BUCKET_MATCH taxonomy in server/src/routes/adminSystemLogs.js
// (source values from services/purchaseAlerts.js, jobs/*.js, routes/webhooks.js)
// — a fixed list rather than derived from loaded logs, since with pagination
// there's no full page of logs to derive tabs from anymore.
const TABS = ["All", "Purchases", "Webhooks", "Jobs", "Email", "Other"];

const AdminSystemLogs = () => {
  const [logs, setLogs] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bucket, setBucket] = useState("All");

  const load = async (useCursor = null, opts = {}) => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get(`/admin/system-logs?bucket=${bucket}${useCursor ? `&cursor=${useCursor}` : ""}`);
      setLogs(data.logs || []);
      setNextCursor(data.nextCursor || null);
      if (!opts.keepHistory) setHistory([]);
    } catch (err) {
      setError(err.message || "Failed to load logs.");
    }
    setLoading(false);
  };

  useEffect(() => { setCursor(null); load(null); }, [bucket]);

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

  return (
    <AdminLayout>
      <div className="p-5 lg:p-8 max-w-3xl">
        <div className="mb-6">
          <h1 className="font-syne font-bold text-ink text-2xl">Cron Jobs & Logs</h1>
          <p className="text-ink/40 font-dm text-sm mt-1">Purchase failures (the real provider error — never shown to customers), webhook errors, and reconciliation cron activity</p>
        </div>

        <div className="flex flex-wrap gap-2 mb-4">
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => setBucket(t)}
              className={`px-3 py-1.5 rounded-full font-dm text-xs transition-colors ${
                bucket === t ? "bg-iris text-accent-ink" : "bg-panel border border-line text-ink/50 hover:text-ink"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mb-6 flex items-start gap-3">
            <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" size={16} />
            <p className="text-red-400 font-dm text-sm">{error}</p>
          </div>
        )}

        {loading ? (
          <div className="card-flat p-8 text-center text-ink/35 font-dm text-sm">Loading logs...</div>
        ) : logs.length === 0 ? (
          <div className="card-flat p-10 text-center">
            <FiTerminal className="text-ink/20 mx-auto mb-3" size={28} />
            <p className="text-ink/40 font-dm text-sm">No log entries{bucket !== "All" ? ` in ${bucket}` : ""} yet.</p>
          </div>
        ) : (
          <div className="card-flat overflow-hidden">
            {logs.map((log, i) => {
              const style = LEVEL_STYLE[log.level] || LEVEL_STYLE.info;
              const Icon = style.icon;
              return (
                <div key={log.id} className={`flex items-start gap-3 p-4 ${i < logs.length - 1 ? "border-b border-line" : ""}`}>
                  <Icon size={14} className={`mt-0.5 shrink-0 ${style.color}`} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-ink font-dm text-sm">{log.source}</p>
                      <span className="text-ink/25 font-dm text-[11px]">{formatDate(log.timestamp)} · {formatTime(log.timestamp)}</span>
                    </div>
                    <p className={`font-dm text-xs mt-0.5 ${style.color}`}>{log.message}</p>
                  </div>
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

export default AdminSystemLogs;
