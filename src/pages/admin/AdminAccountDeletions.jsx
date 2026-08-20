import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import AdminLayout from "../../components/AdminLayout";
import ConfirmModal from "../../components/ConfirmModal";
import CursorPager from "../../components/CursorPager";
import { api } from "../../api";
import { formatDate } from "../../utils/helpers";
import { FiUserX, FiAlertCircle, FiCheck, FiX } from "react-icons/fi";

const TABS = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
];

const AdminAccountDeletions = () => {
  const [tab, setTab] = useState("pending");
  const [requests, setRequests] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [approveTarget, setApproveTarget] = useState(null);

  const load = async (useCursor = null, opts = {}) => {
    setLoading(true);
    setError("");
    try {
      const data = await api.get(`/admin/account-deletions?status=${tab}${useCursor ? `&cursor=${useCursor}` : ""}`);
      setRequests(data.requests || []);
      setNextCursor(data.nextCursor || null);
      if (!opts.keepHistory) setHistory([]);
    } catch (err) {
      setError(err.message || "Failed to load deletion requests.");
    }
    setLoading(false);
  };

  useEffect(() => { setCursor(null); load(null); }, [tab]);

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

  const resolve = async (id, action) => {
    setBusyId(id);
    try {
      await api.post(`/admin/account-deletions/${id}/resolve`, { action });
      load();
    } catch (err) {
      setError(err.message || "Failed to process request.");
    }
    setBusyId(null);
  };

  const confirmApprove = async () => {
    const id = approveTarget;
    setApproveTarget(null);
    await resolve(id, "approve");
  };

  return (
    <AdminLayout>
      <div className="p-5 lg:p-8 max-w-3xl">
        <div className="mb-6">
          <h1 className="font-syne font-bold text-ink text-2xl">Account Deletions</h1>
          <p className="text-ink/40 font-dm text-sm mt-1">Review and process account-deletion requests</p>
        </div>

        <div className="flex gap-2 mb-6 overflow-x-auto">
          {TABS.map((t) => (
            <button
              key={t.value}
              onClick={() => setTab(t.value)}
              className={`px-4 py-2 rounded-xl font-dm text-sm whitespace-nowrap border transition-colors ${
                tab === t.value ? "bg-iris/15 text-iris border-iris/25" : "text-ink/50 border-line hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mb-6 flex items-start gap-3">
            <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" size={16} />
            <div>
              <p className="text-red-400 font-dm text-sm">{error}</p>
              <p className="text-ink/30 font-dm text-xs mt-1">
                Expected endpoint: <code>GET /api/admin/account-deletions</code>. See <code>ADMIN_SETUP.md</code>.
              </p>
            </div>
          </div>
        )}

        {loading ? (
          <div className="card-flat p-8 text-center text-ink/35 font-dm text-sm">Loading requests...</div>
        ) : requests.length === 0 ? (
          <div className="card-flat p-10 text-center">
            <FiUserX className="text-ink/20 mx-auto mb-3" size={28} />
            <p className="text-ink/40 font-dm text-sm">No {tab !== "all" ? tab : ""} requests.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {requests.map((r) => (
              <div key={r.id} className="card-flat p-5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <Link to={`/admin/users/${r.uid}`} className="text-ink font-dm text-sm font-medium hover:text-iris truncate block">
                    {r.email || r.uid}
                  </Link>
                  <p className="text-ink/35 font-dm text-xs mt-1">
                    Requested {r.requestedAt ? formatDate(r.requestedAt) : "—"}
                  </p>
                  {r.reason && <p className="text-ink/40 font-dm text-xs mt-1 italic">"{r.reason}"</p>}
                </div>
                {r.status === "pending" && (
                  <div className="flex gap-2 shrink-0">
                    <button
                      onClick={() => setApproveTarget(r.id)}
                      disabled={busyId === r.id}
                      className="flex items-center gap-1.5 bg-red-500/10 border border-red-500/25 text-red-400 hover:bg-red-500/20 font-dm text-xs px-3 py-2 rounded-lg disabled:opacity-60"
                    >
                      <FiCheck size={13} /> Approve
                    </button>
                    <button
                      onClick={() => resolve(r.id, "reject")}
                      disabled={busyId === r.id}
                      className="flex items-center gap-1.5 text-ink/50 hover:text-ink border border-line font-dm text-xs px-3 py-2 rounded-lg disabled:opacity-60"
                    >
                      <FiX size={13} /> Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        <CursorPager canPrev={history.length > 0} canNext={!!nextCursor} onPrev={goPrev} onNext={goNext} loading={loading} />
      </div>

      <ConfirmModal
        open={!!approveTarget}
        title="Permanently delete this account?"
        message="This deletes the account and all its data. It cannot be undone."
        confirmLabel="Delete Account"
        danger
        onConfirm={confirmApprove}
        onCancel={() => setApproveTarget(null)}
      />
    </AdminLayout>
  );
};

export default AdminAccountDeletions;
