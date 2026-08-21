import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import DashboardLayout from "../components/DashboardLayout";
import PinConfirmModal from "../components/PinConfirmModal";
import { useAuth } from "../context/AuthContext";
import { api } from "../api";
import { formatNaira } from "../utils/helpers";
import { FiCheckCircle, FiClock, FiAlertCircle, FiCopy, FiCheck, FiBookOpen, FiLoader } from "react-icons/fi";

const ResultChecker = () => {
  const { user, userData, fetchUserData } = useAuth();
  const navigate = useNavigate();
  const [plans, setPlans] = useState([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [selected, setSelected] = useState(null);
  const [showPinModal, setShowPinModal] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pinError, setPinError] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [successData, setSuccessData] = useState(null);
  const [copied, setCopied] = useState(false);
  const [checkingPin, setCheckingPin] = useState(false);
  const [pinPollAttempted, setPinPollAttempted] = useState(false);
  const balance = userData?.balance ?? 0;

  useEffect(() => {
    api
      .get("/vtu/exam-plans")
      .then((res) => setPlans(res.content?.varations || []))
      .catch((err) => setError(err.message || "Could not load result checker pin prices."))
      .finally(() => setPlansLoading(false));
  }, []);

  // JAMB no longer needs a candidate Profile ID verified beforehand — Setsub
  // sells it as a generic e-PIN (2026-08-11 provider migration; VTpass
  // required one) — so both WAEC and JAMB go straight to the PIN modal now.
  const handlePick = (plan) => {
    setError("");
    const price = parseFloat(plan.variation_amount);
    if (price > balance) {
      setError("Insufficient balance. Please deposit more funds.");
      return;
    }
    if (!userData?.hasPin) {
      navigate("/set-pin", { state: { returnTo: "/result-checker" } });
      return;
    }
    setSelected(plan);
    setPinError("");
    setShowPinModal(true);
  };

  // WAEC/JAMB pins resolve async — Setsub confirmed the pin/serial attach a
  // few seconds after the purchase call returns, never in it (same
  // provider_summary.service pattern confirmed for electricity — see
  // jobs/reconcileVtu.js). Poll briefly right on the success screen instead
  // of making every customer dig into Transaction History for something
  // that usually shows up this fast.
  const pollForPin = async (reference) => {
    setPinPollAttempted(true);
    setCheckingPin(true);
    const MAX_ATTEMPTS = 8;
    const DELAY_MS = 3000;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      await new Promise((r) => setTimeout(r, DELAY_MS));
      try {
        const res = await api.post(`/vtu/requery/${reference}`, {});
        if (res.pin) {
          setSuccessData((prev) => (prev ? { ...prev, status: res.status, pin: res.pin, serialNumber: res.serialNumber } : prev));
          setCheckingPin(false);
          return;
        }
        if (res.status && !["processing", "pending", "initiated"].includes(res.status)) {
          setSuccessData((prev) => (prev ? { ...prev, status: res.status } : prev));
          setCheckingPin(false);
          return;
        }
      } catch {
        // Transient — keep polling until the attempt budget runs out.
      }
    }
    setCheckingPin(false);
  };

  const handlePinConfirm = async (pin) => {
    setLoading(true);
    setPinError("");
    try {
      const result = await api.post("/vtu/exam", {
        serviceID: selected.serviceID,
        variationCode: selected.variation_code,
        pin,
      });
      await fetchUserData(user.uid);
      setSuccessData(result);
      setShowPinModal(false);
      setSuccess(true);

      if (!result.pin && result.reference) {
        pollForPin(result.reference);
      }
    } catch (err) {
      setPinError(
        err.message?.includes("Insufficient")
          ? "Insufficient balance. Please deposit more funds."
          : err.message || "Purchase failed. Please try again."
      );
    }
    setLoading(false);
  };

  const handleCopy = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const reset = () => {
    setSuccess(false);
    setSuccessData(null);
    setSelected(null);
    setError("");
    setCheckingPin(false);
    setPinPollAttempted(false);
  };

  const isPending = successData?.status === "pending";

  return (
    <DashboardLayout>
      <div className="p-5 lg:p-8 max-w-2xl">
        <div className="mb-7">
          <h1 className="font-syne font-bold text-ink text-2xl">Result Checker & JAMB PINs</h1>
          <p className="text-ink/40 font-dm text-sm mt-1">WAEC result checker and JAMB UTME PINs — charged from your wallet</p>
        </div>

        {success ? (
          <div className="card-flat p-10 flex flex-col items-center text-center gap-5">
            {isPending ? (
              <div className="w-20 h-20 rounded-full bg-yellow-400/15 border-2 border-yellow-400/30 flex items-center justify-center">
                <FiClock size={36} className="text-yellow-500" />
              </div>
            ) : (
              <div className="w-20 h-20 rounded-full bg-iris/15 border-2 border-iris/30 flex items-center justify-center">
                <FiCheckCircle size={36} className="text-iris" />
              </div>
            )}
            <div>
              <h2 className="font-syne font-bold text-ink text-xl mb-2">
                {isPending ? "Processing" : "Pin Purchased!"}
              </h2>
              <p className="text-ink/60 font-dm text-sm">
                <span className="text-iris font-bold">{formatNaira(successData?.amountCharged || 0)}</span>{" "}
                {isPending ? "is being processed for" : "paid for"} {selected?.name}
              </p>
              {isPending && (
                <p className="text-ink/40 font-dm text-xs mt-2">
                  This can take a few minutes to confirm. Check Transactions for your PIN once it's ready.
                </p>
              )}
            </div>

            {successData?.pin && (
              <div className="w-full bg-iris/10 border border-iris/20 rounded-xl px-4 py-3">
                <p className="text-ink/50 font-dm text-xs mb-1">Your PIN</p>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-iris font-syne font-bold text-lg tracking-widest">{successData.pin}</p>
                  <button onClick={() => handleCopy(successData.pin)} className="text-iris/70 hover:text-iris shrink-0">
                    {copied ? <FiCheck size={16} /> : <FiCopy size={16} />}
                  </button>
                </div>
                {successData.serialNumber && (
                  <p className="text-ink/35 font-dm text-xs mt-1">Serial: {successData.serialNumber}</p>
                )}
              </div>
            )}
            {!successData?.pin && checkingPin && (
              <div className="w-full bg-surface border border-line rounded-xl px-4 py-3 flex items-center gap-2.5">
                <FiLoader size={14} className="text-iris animate-spin shrink-0" />
                <p className="text-ink/50 font-dm text-xs">Fetching your PIN — usually just a few seconds...</p>
              </div>
            )}
            {!successData?.pin && !checkingPin && pinPollAttempted && (
              <p className="text-ink/40 font-dm text-xs">
                Still confirming with the provider — your PIN will appear in Transaction History once ready.
              </p>
            )}
            {!successData?.pin && !isPending && successData?.apiResponse && (
              <div className="w-full bg-surface border border-line rounded-xl px-4 py-3">
                <p className="text-ink/50 font-dm text-xs mb-1">Provider Response</p>
                <p className="text-ink font-dm text-sm">{successData.apiResponse}</p>
              </div>
            )}

            <div className="w-full bg-surface border border-line rounded-2xl px-5 py-4 flex justify-between">
              <span className="text-ink/50 font-dm text-sm">Remaining Balance</span>
              <span className="text-ink font-syne font-bold">{formatNaira(userData?.balance ?? 0)}</span>
            </div>
            <button onClick={reset} className="btn-iris w-full">Buy Another Pin</button>
          </div>
        ) : (
          <>
            {error && (
              <div className="bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mb-5 flex items-start gap-3">
                <FiAlertCircle className="text-red-400 mt-0.5 shrink-0" size={16} />
                <p className="text-red-400 font-dm text-sm">{error}</p>
              </div>
            )}

            {plansLoading ? (
              <div className="flex flex-col gap-3">
                {[...Array(3)].map((_, i) => (
                  <div key={i} className="card-flat p-5 h-20 animate-pulse" />
                ))}
              </div>
            ) : plans.length === 0 ? (
              <div className="card-flat p-10 text-center text-ink/35 font-dm text-sm">
                No result checker pins available right now.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {plans.map((p) => (
                  <button
                    key={p.variation_code}
                    onClick={() => handlePick(p)}
                    className={`card-flat p-5 flex items-center gap-4 text-left hover:border-iris/40 transition-colors ${
                      selected?.variation_code === p.variation_code ? "border-iris/40" : ""
                    }`}
                  >
                    <div className="w-11 h-11 rounded-xl bg-iris/10 flex items-center justify-center shrink-0">
                      <FiBookOpen size={18} className="text-iris" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-ink font-dm text-sm font-semibold">{p.name}</p>
                      <p className="text-ink/35 font-dm text-xs">Delivered to your account</p>
                    </div>
                    <p className="text-iris font-syne font-bold shrink-0">{formatNaira(parseFloat(p.variation_amount))}</p>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {showPinModal && (
          <PinConfirmModal
            title="Confirm Purchase"
            amount={parseFloat(selected?.variation_amount || 0)}
            balance={balance}
            summary={[{ label: "Exam", value: selected?.name }]}
            onConfirm={handlePinConfirm}
            onClose={() => { setShowPinModal(false); setPinError(""); }}
            submitting={loading}
            error={pinError}
          />
        )}
      </div>
    </DashboardLayout>
  );
};

export default ResultChecker;
