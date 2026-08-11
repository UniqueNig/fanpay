import React, { useEffect, useState } from "react";
import { api } from "../api";
import { FiX } from "react-icons/fi";

// Quick-pick row of saved numbers for a purchase form — same idea as
// OPay/PalmPay's "recent/saved beneficiaries" chips above the number field.
// Purely presentational + its own data fetch; the parent form only needs to
// handle `onSelect` (fill its own fields from the tapped beneficiary) and
// bump `refreshKey` after saving a new one so this list picks it up.
const BeneficiaryChips = ({ type, onSelect, selectedKey, refreshKey }) => {
  const [beneficiaries, setBeneficiaries] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .get(`/beneficiaries?type=${type}`)
      .then((res) => setBeneficiaries(res.beneficiaries || []))
      .catch(() => setBeneficiaries([]))
      .finally(() => setLoading(false));
  }, [type, refreshKey]);

  const handleDelete = async (e, id) => {
    e.stopPropagation();
    setBeneficiaries((prev) => prev.filter((b) => b.id !== id));
    try {
      await api.delete(`/beneficiaries/${id}`);
    } catch {
      // Deletion is a minor convenience action here (Settings has the
      // authoritative manage view) — a failed delete just means the chip
      // reappears next reload rather than surfacing an error mid-purchase.
    }
  };

  if (loading || beneficiaries.length === 0) return null;

  return (
    <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1 mb-3">
      {beneficiaries.map((b) => (
        <button
          key={b.id}
          type="button"
          onClick={() => onSelect(b)}
          className={`shrink-0 flex items-center gap-2 pl-3.5 pr-2 py-2 rounded-full font-dm text-xs font-medium border whitespace-nowrap transition-colors ${
            selectedKey && selectedKey === b.id
              ? "bg-iris/15 border-iris/40 text-iris"
              : "bg-surface border-line text-ink/70 hover:border-iris/30 hover:text-ink"
          }`}
        >
          {b.label}
          <span
            role="button"
            aria-label={`Remove ${b.label}`}
            onClick={(e) => handleDelete(e, b.id)}
            className="text-ink/25 hover:text-red-400 p-0.5 -mr-1"
          >
            <FiX size={12} />
          </span>
        </button>
      ))}
    </div>
  );
};

export default BeneficiaryChips;
