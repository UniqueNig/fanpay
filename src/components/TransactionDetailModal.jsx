import React, { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiX, FiShare2, FiDownload, FiArrowUpRight, FiArrowDownLeft, FiFlag, FiRepeat, FiCopy, FiCheck } from "react-icons/fi";
import { formatNaira, formatDate, formatTime } from "../utils/helpers";
import { api } from "../api";
import FanFiLogo from "./FanFiLogo";
import { Capacitor } from "@capacitor/core";

const canShare = Capacitor.isNativePlatform() || !!navigator.share;

// Which page (and prefill) a "Repeat" tap should land on — null for
// anything not safely repeatable (deposits, bonuses, refunds, WAEC/JAMB
// which need a freshly-verified profile ID each time). Reads straight off
// the sanitized transaction object the frontend already gets from GET /me
// (see server/src/routes/users.js's sanitizeMeta) — same category emoji
// convention used everywhere else in this app to tell purchase types apart.
function getRepeatTarget(tx) {
  if (tx.type !== "debit") return null;
  switch (tx.category) {
    case "📱":
      return tx.network && tx.phone
        ? { path: "/recharge", state: { repeat: { type: "airtime", network: tx.network, phone: tx.phone, amount: tx.amount } } }
        : null;
    case "📶":
      return tx.network && tx.phone && tx.variationCode
        ? { path: "/recharge", state: { repeat: { type: "data", network: tx.network, phone: tx.phone, variationCode: tx.variationCode } } }
        : null;
    case "⚡":
      return tx.provider && tx.meterNumber
        ? { path: "/bills", state: { repeat: { type: "electricity", provider: tx.provider, meterNumber: tx.meterNumber, meterType: tx.meterType, amount: tx.amount } } }
        : null;
    case "📺":
      return tx.provider && tx.smartCardNumber
        ? { path: "/bills", state: { repeat: { type: "cable", provider: tx.provider, smartCardNumber: tx.smartCardNumber, variationCode: tx.variationCode } } }
        : null;
    case "↗️":
      if (tx.recipientAccountNumber)
        return { path: "/transfer", state: { repeat: { mode: "fanfi", accountNumber: tx.recipientAccountNumber, amount: tx.amount, narration: tx.narration } } };
      if (tx.accountNumber && tx.bank)
        return { path: "/transfer", state: { repeat: { mode: "bank", accountNumber: tx.accountNumber, bankCode: tx.bank, amount: tx.amount, narration: tx.narration } } };
      return null;
    default:
      return null;
  }
}

// Fields already shown elsewhere in the receipt, or internal-only — hidden
// from the generic "extra details" list so it doesn't look redundant/noisy.
// buyingPrice/sellingPrice/maskawasubId are deliberately hidden too — the
// customer already sees what they actually paid as the headline amount;
// our wholesale cost margin and the backend VTU provider's identity are
// internal, not something to expose (and naming a third-party provider on a
// customer-facing receipt reads as bad marketing regardless).
const HIDDEN_KEYS = new Set([
  "id", "type", "title", "amount", "date", "category", "reference",
  "recipientCode", "transferStatus", "vtpassTxId", "maskawasubId",
  "buyingPrice", "sellingPrice", "apiResponse", "adminAction", "adminUid",
]);

const LABELS = {
  bank: "Bank", accountName: "Account Name", narration: "Narration",
  network: "Network", phone: "Phone Number", variationCode: "Plan",
  deliveryStatus: "Delivery Status", provider: "Provider", billType: "Bill Type",
  billersCode: "Meter/Card Number", electricityToken: "Electricity Token", electricityUnits: "Units",
  address: "Address",
  channel: "Channel", paidAt: "Paid At", recipientAccountNumber: "To Account",
  senderAccountNumber: "From Account", reason: "Reason",
};

const toLabel = (key) => LABELS[key] || key.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());

// `allowRepeat` defaults off — this modal is also used in the admin panel
// (AdminTransactions.jsx, AdminUserDetail.jsx) to inspect a CUSTOMER's
// transaction, where a "Repeat" button would try to re-run their purchase
// against the logged-in ADMIN's own wallet/PIN, not the customer's. Only the
// two genuine end-user contexts (Dashboard.jsx, Transactions.jsx) opt in.
const TransactionDetailModal = ({ transaction, onClose, allowRepeat = false }) => {
  const navigate = useNavigate();
  const receiptRef = useRef(null);
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState("");
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportError, setReportError] = useState("");
  const [reportSuccess, setReportSuccess] = useState(false);
  const [copiedField, setCopiedField] = useState(null);

  if (!transaction) return null;
  const tx = transaction;
  const repeatTarget = allowRepeat ? getRepeatTarget(tx) : null;

  const handleRepeat = () => {
    onClose();
    navigate(repeatTarget.path, { state: repeatTarget.state });
  };

  // The actual codes a customer would want to paste elsewhere (meter,
  // exam portal) — not every field needs this, just the ones worth
  // copying verbatim rather than reading and retyping.
  const COPYABLE_KEYS = new Set(["electricityToken", "pin", "serialNumber"]);
  const handleCopyField = (key, val) => {
    navigator.clipboard.writeText(val);
    setCopiedField(key);
    setTimeout(() => setCopiedField((k) => (k === key ? null : k)), 1500);
  };

  // Storage order (whatever order fields were $set on the Transaction doc)
  // isn't the same as what a customer actually cares about most — the
  // token/pin is the whole reason they opened this receipt, not something
  // that should be buried below Fee/Coupon Discount just because those
  // happened to be written to the DB first. Pulled to the top, in this
  // priority order; everything else keeps its original relative order.
  const PRIORITY_KEYS = ["electricityToken", "electricityUnits", "pin", "serialNumber"];
  const extraEntries = Object.entries(tx)
    .filter(([key, val]) => !HIDDEN_KEYS.has(key) && val !== null && val !== undefined && val !== "")
    .sort((a, b) => {
      const ai = PRIORITY_KEYS.indexOf(a[0]);
      const bi = PRIORITY_KEYS.indexOf(b[0]);
      if (ai === -1 && bi === -1) return 0;
      if (ai === -1) return 1;
      if (bi === -1) return -1;
      return ai - bi;
    });

  const captureReceipt = async () => {
    // html2canvas is code-split, loaded on demand over the network the
    // first time a receipt is generated in a session — a single flaky
    // request here (the exact failure mode this whole session kept
    // hitting with Setsub/MongoDB) surfaces as "Could not generate
    // receipt," indistinguishable from an actual rendering bug, and the
    // user has no way to tell the difference. One silent retry before
    // giving up covers that case without making a real rendering failure
    // take any longer to report.
    let html2canvas;
    try {
      html2canvas = (await import("html2canvas")).default;
    } catch {
      html2canvas = (await import("html2canvas")).default;
    }
    const canvas = await html2canvas(receiptRef.current, { backgroundColor: "#F6F3FB", scale: 2 });
    return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  };

  const downloadBlob = (blob) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `fanfi-receipt-${tx.reference}.png`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Android/iOS WebViews support neither <a download> nor navigator.share
  // with files, so in the app write the PNG to the cache dir and open the
  // native share sheet (which also offers "Save to Photos/Files").
  const shareNative = async (blob) => {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"),
      import("@capacitor/share"),
    ]);
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const { uri } = await Filesystem.writeFile({
      path: `fanfi-receipt-${tx.reference}.png`,
      data,
      directory: Directory.Cache,
    });
    await Share.share({ title: "FanFi Receipt", text: tx.title, files: [uri] });
  };

  const handleShare = async () => {
    setSharing(true);
    setShareError("");

    let blob;
    try {
      blob = await captureReceipt();
    } catch (err) {
      console.error("Receipt image generation failed:", err);
      setShareError("Could not generate receipt. Try again.");
      setSharing(false);
      return;
    }

    if (Capacitor.isNativePlatform()) {
      try {
        await shareNative(blob);
      } catch (err) {
        // Dismissing the share sheet rejects too — only surface real failures.
        if (!/cancel/i.test(err?.message || "")) {
          console.error("Native receipt share failed:", err);
          setShareError("Could not share receipt. Try again.");
        }
      }
      setSharing(false);
      return;
    }

    const file = new File([blob], `fanfi-receipt-${tx.reference}.png`, { type: "image/png" });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "FanFi Receipt", text: tx.title });
        setSharing(false);
        return;
      } catch (err) {
        if (err.name === "AbortError") { setSharing(false); return; } // user cancelled — not a failure
        // Some browsers (notably iOS Safari) can reject the native share
        // sheet even after canShare() said yes — e.g. if there's been any
        // async delay since the tap. The image itself is already generated
        // fine at this point, so fall back to a direct download rather than
        // leaving the user with a dead-end error.
        console.error("navigator.share failed, falling back to download:", err);
      }
    }

    downloadBlob(blob);
    setSharing(false);
  };

  const handleReport = async () => {
    if (!reportReason.trim()) {
      setReportError("Describe the problem first.");
      return;
    }
    setReportSubmitting(true);
    setReportError("");
    try {
      await api.post("/disputes", { transactionRef: tx.reference, reason: reportReason.trim() });
      setReportSuccess(true);
      setReporting(false);
    } catch (err) {
      setReportError(err.message || "Could not submit report. Try again.");
    }
    setReportSubmitting(false);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        className="w-full max-w-sm bg-panel border border-line rounded-2xl overflow-hidden shadow-2xl max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-line">
          <h3 className="font-syne font-semibold text-ink text-base">Transaction Details</h3>
          <button onClick={onClose} className="text-ink/40 hover:text-ink">
            <FiX size={18} />
          </button>
        </div>

        {/* Receipt content — captured as an image for sharing */}
        <div ref={receiptRef} className="bg-surface p-6">
          <div className="flex items-center justify-center mb-5">
            <FanFiLogo className="h-7 w-auto" />
          </div>

          <div className="flex flex-col items-center text-center mb-6">
            <div className="w-14 h-14 rounded-2xl bg-panel border border-line flex items-center justify-center text-2xl mb-3">
              {tx.category}
            </div>
            <div className="flex items-center gap-1.5">
              {tx.type === "credit" ? (
                <FiArrowDownLeft size={14} className="text-iris" />
              ) : (
                <FiArrowUpRight size={14} className="text-red-400" />
              )}
              <span className={`font-syne font-bold text-2xl ${tx.type === "credit" ? "text-iris" : "text-red-400"}`}>
                {tx.type === "debit" ? "-" : "+"}{formatNaira(tx.amount)}
              </span>
            </div>
            <p className="text-ink/60 font-dm text-sm mt-1">{tx.title}</p>
          </div>

          <div className="flex flex-col rounded-xl overflow-hidden border border-line">
            {[
              { label: "Date", val: `${formatDate(tx.date)} · ${formatTime(tx.date)}` },
              { label: "Reference", val: tx.reference },
              ...extraEntries.map(([key, val]) => ({ label: toLabel(key), val: String(val), fieldKey: key })),
            ].map((r, i) => (
              <div key={i} className={`flex items-center justify-between gap-4 px-4 py-3 ${i % 2 === 0 ? "bg-panel/60" : "bg-transparent"}`}>
                <span className="text-ink/45 font-dm text-xs shrink-0">{r.label}</span>
                <span className="text-ink font-dm text-xs font-medium text-right break-all flex items-center justify-end gap-1.5">
                  {r.val}
                  {COPYABLE_KEYS.has(r.fieldKey) && (
                    <button
                      onClick={() => handleCopyField(r.fieldKey, r.val)}
                      className="text-ink/40 hover:text-iris shrink-0"
                      title="Copy"
                    >
                      {copiedField === r.fieldKey ? <FiCheck size={12} /> : <FiCopy size={12} />}
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>

          <p className="text-ink/25 font-dm text-[10px] text-center mt-5">Powered by FanFi</p>
        </div>

        <div className="p-5 pt-4">
          {shareError && <p className="text-red-400 font-dm text-xs mb-3 text-center">{shareError}</p>}
          <button
            onClick={handleShare}
            disabled={sharing}
            className="btn-iris w-full flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {canShare ? <FiShare2 size={15} /> : <FiDownload size={15} />}
            {sharing ? "Generating..." : canShare ? "Share Receipt" : "Download Receipt"}
          </button>

          {repeatTarget && (
            <button
              onClick={handleRepeat}
              className="w-full flex items-center justify-center gap-2 border border-iris/25 hover:bg-iris/10 text-iris font-dm text-sm font-medium rounded-xl py-3 mt-2.5"
            >
              <FiRepeat size={15} /> Repeat This Transaction
            </button>
          )}

          {reportSuccess ? (
            <p className="text-iris font-dm text-xs text-center mt-4">
              Reported — our team will review this transaction.
            </p>
          ) : reporting ? (
            <div className="mt-4">
              <textarea
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="input-field-light min-h-[70px] resize-none text-sm"
                placeholder="What went wrong with this transaction?"
              />
              {reportError && <p className="text-red-400 font-dm text-xs mt-2">{reportError}</p>}
              <div className="flex gap-2 mt-2">
                <button
                  onClick={() => { setReporting(false); setReportError(""); }}
                  className="flex-1 font-dm text-xs text-ink/50 hover:text-ink border border-line rounded-xl py-2.5"
                >
                  Cancel
                </button>
                <button
                  onClick={handleReport}
                  disabled={reportSubmitting}
                  className="flex-1 font-dm text-xs font-medium text-red-400 border border-red-500/25 hover:bg-red-500/10 rounded-xl py-2.5 disabled:opacity-60"
                >
                  {reportSubmitting ? "Submitting..." : "Submit Report"}
                </button>
              </div>
            </div>
          ) : (
            <button
              onClick={() => setReporting(true)}
              className="w-full flex items-center justify-center gap-1.5 text-ink/40 hover:text-red-400 font-dm text-xs mt-4"
            >
              <FiFlag size={12} /> Report a problem
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default TransactionDetailModal;
