import React, { useEffect, useState } from "react";
import AdminLayout from "../../components/AdminLayout";
import { api } from "../../api";
import { formatDate, formatTime } from "../../utils/helpers";
import { FiAlertCircle, FiTerminal, FiAlertTriangle, FiInfo } from "react-icons/fi";

const LEVEL_STYLE = {
  error: { color: "text-red-400", icon: FiAlertTriangle },
  warn: { color: "text-yellow-400", icon: FiAlertTriangle },
  info: { color: "text-ink/50", icon: FiInfo },
};

// Groups the free-form `source` strings SystemLog entries actually use
// (see server/src/services/purchaseAlerts.js, jobs/*.js, routes/webhooks.js)
// into a handful of tabs — computed from a prefix/substring match rather
// than a hardcoded list, so a new source shows up under a sensible bucket
// (or falls into "Other") without this file needing to know about it ahead
// of time.
function bucketOf(source) {
  if (source.startsWith("vtuPurchase")) return "Purchases";
  if (source.toLowerCase().includes("webhook")) return "Webhooks";
  if (source === "balanceReconciliation" || source === "reconcileVtu" || source === "bonusMaturation" || source === "growthEngine") return "Jobs";
  if (source === "email") return "Email";
  return "Other";
}

const AdminSystemLogs = () => {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("All");

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get("/admin/system-logs");
      setLogs(data.logs || []);
    } catch (err) {
      setError(err.message || "Failed to load logs.");
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const tabs = ["All", ...new Set(logs.map((l) => bucketOf(l.source)))];
  const visibleLogs = filter === "All" ? logs : logs.filter((l) => bucketOf(l.source) === filter);

  return (
    <AdminLayout>
      <div className="p-5 lg:p-8 max-w-3xl">
        <div className="mb-6">
          <h1 className="font-syne font-bold text-ink text-2xl">Cron Jobs & Logs</h1>
          <p className="text-ink/40 font-dm text-sm mt-1">Purchase failures (the real provider error — never shown to customers), webhook errors, and reconciliation cron activity</p>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mb-6 flex items-start gap-3">
            <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" size={16} />
            <p className="text-red-400 font-dm text-sm">{error}</p>
          </div>
        )}

        {!loading && logs.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-4">
            {tabs.map((tab) => (
              <button
                key={tab}
                onClick={() => setFilter(tab)}
                className={`px-3 py-1.5 rounded-full font-dm text-xs transition-colors ${
                  filter === tab ? "bg-iris text-accent-ink" : "bg-panel border border-line text-ink/50 hover:text-ink"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="card-flat p-8 text-center text-ink/35 font-dm text-sm">Loading logs...</div>
        ) : logs.length === 0 ? (
          <div className="card-flat p-10 text-center">
            <FiTerminal className="text-ink/20 mx-auto mb-3" size={28} />
            <p className="text-ink/40 font-dm text-sm">No log entries yet.</p>
          </div>
        ) : (
          <div className="card-flat overflow-hidden">
            {visibleLogs.map((log, i) => {
              const style = LEVEL_STYLE[log.level] || LEVEL_STYLE.info;
              const Icon = style.icon;
              return (
                <div key={log.id} className={`flex items-start gap-3 p-4 ${i < visibleLogs.length - 1 ? "border-b border-line" : ""}`}>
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
      </div>
    </AdminLayout>
  );
};

export default AdminSystemLogs;
