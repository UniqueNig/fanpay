import React, { useEffect, useState } from "react";
import DashboardLayout from "../components/DashboardLayout";
import TransactionDetailModal from "../components/TransactionDetailModal";
import CursorPager from "../components/CursorPager";
import { api } from "../api";
import { formatNaira, formatDate, formatTime } from "../utils/helpers";
import { FiArrowUpRight, FiArrowDownLeft, FiPlusCircle, FiSearch, FiAlertCircle } from "react-icons/fi";
import { Link } from "react-router-dom";

const PAGE_SIZE = 20;
const TYPE_FILTERS = [
  { value: "", label: "All" },
  { value: "credit", label: "Credits" },
  { value: "debit", label: "Debits" },
];

const Transactions = () => {
  const [transactions, setTransactions] = useState([]);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("");
  const [cursor, setCursor] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);

  const load = async (useCursor = null, opts = {}) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set("search", search.trim());
      if (type) params.set("type", type);
      params.set("limit", String(PAGE_SIZE));
      if (useCursor) params.set("cursor", useCursor);
      const data = await api.get(`/users/me/transactions?${params.toString()}`);
      setTransactions(data.transactions || []);
      setNextCursor(data.nextCursor || null);
      if (!opts.keepHistory) setHistory([]);
    } catch (err) {
      setError(err.message || "Failed to load transactions.");
    }
    setLoading(false);
  };

  useEffect(() => {
    setCursor(null);
    load(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  const handleSearch = (e) => {
    e.preventDefault();
    setCursor(null);
    load(null);
  };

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
    <DashboardLayout>
      <div className="p-5 lg:p-8 max-w-3xl">
        <div className="mb-7">
          <h1 className="font-syne font-bold text-ink text-2xl">Transactions</h1>
          <p className="text-ink/40 font-dm text-sm mt-1">Every deposit, transfer, and payment on your account</p>
        </div>

        <div className="flex flex-wrap items-center gap-3 mb-6">
          <form onSubmit={handleSearch} className="relative flex-1 min-w-[200px] max-w-sm">
            <FiSearch size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title or reference"
              className="input-field-light pl-10"
            />
          </form>
          <div className="flex gap-2 ml-auto">
            {TYPE_FILTERS.map((f) => (
              <button
                key={f.value}
                onClick={() => setType(f.value)}
                className={`px-4 py-2 rounded-xl font-dm text-xs font-medium border transition-colors ${
                  type === f.value
                    ? "bg-iris/15 border-iris/25 text-iris"
                    : "bg-surface border-line text-ink/50 hover:text-ink"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mb-6 flex items-start gap-3">
            <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" size={16} />
            <p className="text-red-400 font-dm text-sm">{error}</p>
          </div>
        )}

        <div className="card-flat overflow-hidden">
          {loading ? (
            <div className="py-16 text-center text-ink/35 font-dm text-sm">Loading transactions...</div>
          ) : transactions.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-6 text-center">
              <div className="w-16 h-16 rounded-2xl bg-surface border border-line flex items-center justify-center mb-4 text-2xl">
                💳
              </div>
              <p className="text-ink font-syne font-semibold text-base mb-1">
                {search || type ? "No matching transactions" : "No transactions yet"}
              </p>
              {search || type ? (
                <p className="text-ink/40 font-dm text-sm">Try a different search or filter</p>
              ) : (
                <>
                  <p className="text-ink/40 font-dm text-sm mb-5">Fund your wallet to get started</p>
                  <Link to="/deposit" className="flex items-center gap-2 btn-iris text-sm px-6 py-3">
                    <FiPlusCircle size={15} />
                    Deposit Money
                  </Link>
                </>
              )}
            </div>
          ) : (
            transactions.map((tx, i) => (
              <button
                key={tx.id || i}
                onClick={() => setSelected(tx)}
                className={`w-full flex items-center justify-between p-4 text-left hover:bg-surface transition-colors ${
                  i < transactions.length - 1 ? "border-b border-line" : ""
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-surface border border-line flex items-center justify-center text-base shrink-0">
                    {tx.category}
                  </div>
                  <div className="min-w-0">
                    <p className="text-ink font-dm text-sm font-medium truncate">{tx.title}</p>
                    <p className="text-ink/35 font-dm text-xs">
                      {formatDate(tx.date)} · {formatTime(tx.date)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 ml-2">
                  {tx.type === "credit" ? (
                    <FiArrowDownLeft size={13} className="text-iris" />
                  ) : (
                    <FiArrowUpRight size={13} className="text-red-400" />
                  )}
                  <span
                    className={`font-syne font-semibold text-sm ${
                      tx.type === "credit" ? "text-iris" : "text-red-400"
                    }`}
                  >
                    {tx.type === "debit" ? "-" : "+"}{formatNaira(tx.amount)}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>

        <CursorPager canPrev={history.length > 0} canNext={!!nextCursor} onPrev={goPrev} onNext={goNext} loading={loading} />
      </div>

      {selected && <TransactionDetailModal transaction={selected} onClose={() => setSelected(null)} allowRepeat />}
    </DashboardLayout>
  );
};

export default Transactions;
