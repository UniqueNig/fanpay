import React, { useState, useEffect } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PinConfirmModal from "../components/PinConfirmModal";
import { useAuth } from "../context/AuthContext";
import { api } from "../api";
import { RECHARGE_NETWORKS, formatNaira } from "../utils/helpers";
import { FiCheckCircle, FiAlertCircle, FiLoader, FiRadio } from "react-icons/fi";
import { Link, useNavigate } from "react-router-dom";

// Mifi/router data plans — a genuinely separate Setsub catalog from
// Recharge.jsx's Data tab, which is still Maskawasub (regular SIM data).
// MTN and Airtel have real broadband plans (confirmed live, 2026-08-26);
// GLO and 9mobile don't — still shown so a customer can see that plainly
// rather than wondering why the network selector is missing options. GLO's
// "Campus Booster" comes through this same underlying Setsub endpoint but
// is deliberately filtered out here and shown on the Buy Data page instead
// (Recharge.jsx) — it's a phone data bundle, not router/Mifi hardware.
const Broadband = () => {
  const { user, userData, fetchUserData } = useAuth();
  const navigate = useNavigate();
  const [network, setNetwork] = useState(null);
  const [phone, setPhone] = useState("");
  const [plans, setPlans] = useState([]);
  const [plansLoading, setPlansLoading] = useState(false);
  const [plansError, setPlansError] = useState("");
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinError, setPinError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const balance = userData?.balance ?? 0;

  useEffect(() => {
    if (!network) {
      setPlans([]);
      setSelectedPlan(null);
      return;
    }
    setPlansLoading(true);
    setPlansError("");
    setSelectedPlan(null);
    api
      .get(`/vtu/broadband-plans/${network.id}`)
      // GLO's "Campus Booster" comes through this same endpoint (it shares
      // Setsub's data catalog with true broadband plans) but is surfaced on
      // the Buy Data page instead — see Recharge.jsx — since it's a phone
      // data bundle, not router/Mifi hardware, and "Broadband" reads as
      // router-only to someone shopping for a cheap data plan.
      .then((res) => setPlans((res?.content?.varations || []).filter((p) => !/^campus booster/i.test(p.name))))
      .catch(() => setPlansError("Could not load broadband plans. Try again."))
      .finally(() => setPlansLoading(false));
  }, [network]);

  const finalAmount = parseFloat(selectedPlan?.variation_amount || 0);

  const handlePayClick = (e) => {
    e.preventDefault();
    setError("");
    if (!network || !phone || !selectedPlan) return;
    if (finalAmount > balance) {
      setError("Insufficient balance. Please deposit more funds.");
      return;
    }
    if (!userData?.hasPin) {
      navigate("/set-pin", { state: { returnTo: "/broadband" } });
      return;
    }
    setPinError("");
    setShowPinModal(true);
  };

  const handlePinConfirm = async (pin) => {
    setLoading(true);
    setPinError("");
    try {
      await api.post("/vtu/broadband", {
        network: network.id, phone, variationCode: selectedPlan.variation_code, pin,
      });
      await fetchUserData(user.uid);
      setShowPinModal(false);
      setSuccess(true);
    } catch (err) {
      setPinError(err.message?.includes("Insufficient")
        ? "Insufficient balance. Please deposit more funds."
        : err.message || "Purchase failed. Please try again.");
    }
    setLoading(false);
  };

  const reset = () => {
    setSuccess(false); setNetwork(null); setPhone("");
    setPlans([]); setSelectedPlan(null); setError("");
  };

  return (
    <DashboardLayout>
      <div className="p-5 lg:p-8 max-w-lg">
        <div className="mb-7">
          <h1 className="font-syne font-bold text-ink text-2xl">Broadband</h1>
          <p className="text-ink/40 font-dm text-sm mt-1">Mifi and router data plans — charged from your wallet</p>
        </div>

        {success ? (
          <div className="card-flat p-10 flex flex-col items-center text-center gap-5">
            <div className="w-20 h-20 rounded-full flex items-center justify-center border-2"
              style={{ backgroundColor: network?.color + "20", borderColor: network?.color + "50" }}>
              <FiCheckCircle size={36} style={{ color: network?.color }} />
            </div>
            <div>
              <h2 className="font-syne font-bold text-ink text-xl mb-2">Broadband Delivered!</h2>
              <p className="text-ink/60 font-dm text-sm">
                <span className="font-bold" style={{ color: network?.color }}>{formatNaira(finalAmount)}</span>{" "}
                sent to {phone} · {network?.label}
              </p>
            </div>
            <div className="w-full bg-surface border border-line rounded-2xl px-5 py-4 flex justify-between">
              <span className="text-ink/50 font-dm text-sm">Remaining Balance</span>
              <span className="text-ink font-syne font-bold">{formatNaira(userData?.balance ?? 0)}</span>
            </div>
            <button onClick={reset} className="btn-iris w-full">Buy Another Plan</button>
          </div>
        ) : (
          <div className="card-flat p-6">
            <div className={`${balance === 0 ? "bg-red-500/8 border-red-500/20" : "bg-gold/8 border-gold/20"} border rounded-2xl px-5 py-4 mb-5 flex items-center justify-between`}>
              <div>
                <p className="text-ink/50 font-dm text-xs uppercase tracking-wider mb-1">Wallet Balance</p>
                <p className={`font-syne font-bold text-xl ${balance === 0 ? "text-red-400" : "text-gold"}`}>{formatNaira(balance)}</p>
              </div>
              {balance === 0 && (
                <Link to="/deposit" className="text-iris font-dm text-xs border border-iris/30 rounded-xl px-3 py-1.5 hover:bg-iris/10 transition-colors">Add funds →</Link>
              )}
            </div>

            {error && (
              <div className="flex items-center gap-2 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-3 mb-4">
                <FiAlertCircle size={15} className="text-red-400 flex-shrink-0" />
                <p className="text-red-400 font-dm text-sm">{error}</p>
              </div>
            )}

            <form onSubmit={handlePayClick} className="flex flex-col gap-5">
              <div>
                <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Select Network</label>
                <div className="grid grid-cols-2 gap-2.5">
                  {RECHARGE_NETWORKS.map((n) => (
                    <button key={n.id} type="button" onClick={() => setNetwork(n)}
                      className={`py-4 px-3 rounded-xl font-syne font-bold text-base border-2 transition-all duration-200 ${
                        network?.id === n.id ? "scale-105" : "border-line bg-surface hover:bg-line text-ink/55"}`}
                      style={network?.id === n.id
                        ? { color: n.color, borderColor: n.color + "80", backgroundColor: n.color + "15", boxShadow: `0 0 16px ${n.color}25` }
                        : undefined}>
                      {n.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">SIM / Phone Number</label>
                <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)}
                  className="input-field-light text-base" placeholder="08012345678" maxLength={11} required />
              </div>

              <div>
                <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Select Plan</label>
                {!network ? (
                  <p className="text-ink/40 font-dm text-sm">Select a network first</p>
                ) : plansLoading ? (
                  <div className="flex items-center gap-2 text-ink/40 font-dm text-sm py-4">
                    <FiLoader size={15} className="animate-spin" /> Loading plans...
                  </div>
                ) : plansError ? (
                  <p className="text-red-400 font-dm text-sm">{plansError}</p>
                ) : plans.length === 0 ? (
                  <div className="flex items-start gap-2.5 bg-surface border border-line rounded-xl px-4 py-3">
                    <FiRadio size={15} className="text-ink/30 mt-0.5 shrink-0" />
                    <p className="text-ink/40 font-dm text-sm">No broadband plans available for {network.label} right now.</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2.5 max-h-96 overflow-y-auto pr-1">
                    {plans.map((plan) => (
                      <button key={plan.variation_code} type="button"
                        onClick={() => setSelectedPlan(plan)}
                        className={`flex items-center justify-between px-4 py-3 rounded-xl border font-dm text-sm text-left transition-all duration-200 ${
                          selectedPlan?.variation_code === plan.variation_code
                            ? "bg-gold/15 border-gold/40"
                            : "bg-surface border-line hover:bg-line hover:border-iris/30"
                        }`}>
                        <span className="text-ink">{plan.name}</span>
                        <span className={`font-syne font-bold shrink-0 ml-3 ${selectedPlan?.variation_code === plan.variation_code ? "text-gold" : "text-ink"}`}>
                          {formatNaira(parseFloat(plan.variation_amount))}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button type="submit"
                disabled={loading || !network || !phone || !selectedPlan || finalAmount > balance}
                className="btn-iris flex items-center justify-center gap-2 py-4 text-base disabled:opacity-50 disabled:cursor-not-allowed">
                {loading ? "Processing..." : `Pay ${finalAmount ? formatNaira(finalAmount) : ""} from Wallet`}
              </button>

              <p className="text-ink/30 font-dm text-xs text-center">
                Charged from your wallet balance · Delivery may take a few minutes to confirm
              </p>
            </form>
          </div>
        )}

        {showPinModal && (
          <PinConfirmModal
            title="Confirm Purchase"
            amount={finalAmount}
            summary={[
              { label: "Network", value: network?.label },
              { label: "SIM Number", value: phone },
              { label: "Plan", value: selectedPlan?.name },
            ]}
            balance={balance}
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

export default Broadband;
