import React, { useState, useEffect, useRef } from "react";
import DashboardLayout from "../components/DashboardLayout";
import PinConfirmModal from "../components/PinConfirmModal";
import ProviderCustomerCare from "../components/ProviderCustomerCare";
import BeneficiaryChips from "../components/BeneficiaryChips";
import { useAuth } from "../context/AuthContext";
import { api } from "../api";
import { BILL_TYPES, ELECTRICITY_MIN_AMOUNT, formatNaira } from "../utils/helpers";
import { FiCheckCircle, FiAlertCircle, FiLoader, FiClock } from "react-icons/fi";
import { Link, useNavigate, useLocation } from "react-router-dom";

// Setsub's verify endpoints occasionally fail on a genuinely-real number's
// very first check, then succeed moments later on an identical retry (cause
// unconfirmed — cold-start latency on Setsub's end is the leading theory,
// noticed live 2026-08-19) — retried here, silently, before ever showing
// "could not verify", so a valid smartcard/meter doesn't flash a scary
// error a user has no way to know is transient. A number that genuinely
// doesn't exist still fails every attempt and shows the error as before,
// just a couple seconds later than it used to.
async function verifyWithRetry(path, isCancelled, attempts = 3, delayMs = 700) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (isCancelled()) return null;
    try {
      const res = await api.get(path);
      if (res.customerName) return res;
    } catch {
      // fall through to retry
    }
    if (attempt < attempts - 1) await new Promise((r) => setTimeout(r, delayMs));
  }
  return null;
}

const Bills = () => {
  const { user, userData, fetchUserData } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const repeat = location.state?.repeat;
  const repeatPlanApplied = useRef(false);
  const [selectedType, setSelectedType] = useState(() => {
    if (repeat?.type === "cable" || repeat?.type === "electricity") {
      return BILL_TYPES.find((bt) => bt.id === repeat.type) || null;
    }
    return null;
  });
  const [form, setForm] = useState(() => ({
    provider: repeat?.provider || "",
    meterNumber: repeat?.meterNumber || repeat?.smartCardNumber || "",
    amount: repeat?.amount ? String(repeat.amount) : "",
    meterType: repeat?.meterType || "prepaid",
    phone: "",
  }));
  const [saveBeneficiary, setSaveBeneficiary] = useState(false);
  const [beneficiaryLabel, setBeneficiaryLabel] = useState("");
  const [beneficiaryRefresh, setBeneficiaryRefresh] = useState(0);
  const [success, setSuccess] = useState(false);
  const [successData, setSuccessData] = useState(null);
  const [paidAmount, setPaidAmount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [cablePlans, setCablePlans] = useState([]);
  const [plansLoading, setPlansLoading] = useState(false);
  const [plansError, setPlansError] = useState("");
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [cableVerify, setCableVerify] = useState(null);
  const [verifyLoading, setVerifyLoading] = useState(false);
  const [elecVerify, setElecVerify] = useState(null);
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinError, setPinError] = useState("");
  const [checkingToken, setCheckingToken] = useState(false);
  const [tokenPollAttempted, setTokenPollAttempted] = useState(false);
  const [pricing, setPricing] = useState(null);
  const [couponCode, setCouponCode] = useState("");
  const [extraCableProviders, setExtraCableProviders] = useState([]);
  const [extraDiscoProviders, setExtraDiscoProviders] = useState([]);
  const balance = userData?.balance ?? 0;
  const isCable = selectedType?.id === "cable";
  const isElectricity = selectedType?.id === "electricity";

  useEffect(() => {
    api.get("/pricing").then((res) => setPricing(res.pricing)).catch(() => {});
  }, []);

  // Admin-added cable providers (e.g. Showmax) beyond the hardcoded 3.
  useEffect(() => {
    if (!isCable) return;
    api.get("/networks/cable").then((res) => setExtraCableProviders(res.networks || [])).catch(() => setExtraCableProviders([]));
  }, [isCable]);

  // Admin-added electricity discos beyond the hardcoded 8 — same pattern as cable above.
  useEffect(() => {
    if (!isElectricity) return;
    api.get("/networks/electricity").then((res) => setExtraDiscoProviders(res.networks || [])).catch(() => setExtraDiscoProviders([]));
  }, [isElectricity]);

  const providerOptions = isCable
    ? [...selectedType.providers.map((p) => ({ value: p, label: p })), ...extraCableProviders.map((n) => ({ value: n.id, label: n.label }))]
    : isElectricity
    ? [...selectedType.providers.map((p) => ({ value: p, label: p })), ...extraDiscoProviders.map((n) => ({ value: n.id, label: n.label }))]
    : (selectedType?.providers || []).map((p) => ({ value: p, label: p }));

  const handleChange = (f) => (e) => setForm((p) => ({ ...p, [f]: e.target.value }));

  // Prefill from the account's saved phone once, without overriding anything
  // the user has already typed — still collected and shown on the receipt
  // even though Setsub's electricity/cable endpoints don't actually require
  // it, and it may need to differ from the account's phone (e.g. a family
  // member's meter), so it stays editable rather than locked to the profile.
  useEffect(() => {
    if (userData?.phone && !form.phone) setForm((p) => ({ ...p, phone: userData.phone }));
  }, [userData]);

  // Cable bouquets have fixed Setsub-defined prices/codes — a blank
  // variationCode (the old behavior) is guaranteed to be rejected.
  useEffect(() => {
    if (!isCable || !form.provider) {
      setCablePlans([]);
      setSelectedPlan(null);
      return;
    }
    setPlansLoading(true);
    setPlansError("");
    setSelectedPlan(null);
    api
      .get(`/vtu/cable-plans/${form.provider}`)
      .then((res) => setCablePlans(res?.content?.varations || []))
      .catch(() => setPlansError("Could not load bouquets. Try again."))
      .finally(() => setPlansLoading(false));
  }, [isCable, form.provider]);

  // "Repeat this purchase" prefill (TransactionDetailModal.jsx) for cable —
  // provider/smartcard number are set synchronously in useState above, but
  // the bouquet can only be matched once cablePlans has actually loaded for
  // that provider (fetched by the effect just above, which itself resets
  // selectedPlan to null on every load — this runs after, on the same
  // dependency, to fill it back in with the repeated bouquet).
  useEffect(() => {
    if (!repeat?.variationCode || repeatPlanApplied.current || cablePlans.length === 0) return;
    const match = cablePlans.find((p) => p.variation_code === repeat.variationCode);
    if (match) {
      setSelectedPlan(match);
      repeatPlanApplied.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cablePlans]);

  // Confirms the smartcard is a real active subscription and shows the
  // account holder's name before payment — same trust pattern as resolving
  // a bank account name before a transfer. Debounced (waits for typing to
  // pause) and guards against stale responses — without both, rapid typing
  // fires one request per keystroke and whichever happens to resolve last
  // (not necessarily the one for the final, complete number) wins, which
  // could leave the UI stuck on "Verifying..." or showing a mismatched result.
  // Payment is blocked until this resolves to a real name — Setsub's verify
  // endpoint is reliable (unlike the earlier Maskawasub-backed version,
  // which had to fall back to a non-blocking warning because its verify
  // endpoints were frequently broken). See verifyWithRetry above for the
  // one real quirk Setsub's verify still has.
  useEffect(() => {
    if (!isCable || !form.provider || form.meterNumber.length < 10) {
      setCableVerify(null);
      setVerifyLoading(false);
      return;
    }
    let cancelled = false;
    setVerifyLoading(true);
    setCableVerify(null);
    const t = setTimeout(async () => {
      const res = await verifyWithRetry(`/vtu/verify-cable/${form.provider}/${form.meterNumber}`, () => cancelled);
      if (!cancelled) {
        if (res) setCableVerify(res);
        setVerifyLoading(false);
      }
    }, 500);
    return () => { cancelled = true; clearTimeout(t); };
  }, [isCable, form.provider, form.meterNumber]);

  // Same trust pattern as cable — confirm the meter is real and show the
  // owner's name before payment, OPay/PalmPay-style.
  useEffect(() => {
    if (!isElectricity || !form.provider || form.meterNumber.length < 10) {
      setElecVerify(null);
      setVerifyLoading(false);
      return;
    }
    let cancelled = false;
    setVerifyLoading(true);
    setElecVerify(null);
    const t = setTimeout(async () => {
      const res = await verifyWithRetry(
        `/vtu/verify-electricity/${form.provider}/${form.meterNumber}?type=${form.meterType || "prepaid"}`,
        () => cancelled
      );
      if (!cancelled) {
        if (res) setElecVerify(res);
        setVerifyLoading(false);
      }
    }, 500);
    return () => { cancelled = true; clearTimeout(t); };
  }, [isElectricity, form.provider, form.meterNumber, form.meterType]);

  const displayAmount = isCable ? parseFloat(selectedPlan?.variation_amount || 0) : parseFloat(form.amount || 0);
  const verifiedAccountName = isCable ? cableVerify?.customerName : isElectricity ? elecVerify?.customerName : null;
  // Cable's displayAmount is already the final selling price (from the
  // catalog) — nothing to add on top. Electricity is percent-of-face-value
  // now (see routes/pricing.js's electricitySellingPercent), not a flat fee.
  const totalAmount = isElectricity && pricing?.electricitySellingPercent != null
    ? displayAmount * (pricing.electricitySellingPercent / 100)
    : displayAmount;
  const fee = totalAmount - displayAmount;

  // Electricity tokens resolve a few seconds after the purchase call
  // returns (never immediately — Setsub confirms async), so the success
  // screen polls briefly for it instead of making every customer dig into
  // Transaction History to see something that usually shows up this fast.
  // Bounded (8 tries, 3s apart, ~24s total) — if Setsub is slower than
  // that this once, it still resolves on its own via the background job,
  // just not live on this screen.
  const pollForToken = async (reference) => {
    setTokenPollAttempted(true);
    setCheckingToken(true);
    const MAX_ATTEMPTS = 8;
    const DELAY_MS = 3000;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      await new Promise((r) => setTimeout(r, DELAY_MS));
      try {
        const res = await api.post(`/vtu/requery/${reference}`, {});
        if (res.electricityToken) {
          setSuccessData((prev) => (prev ? { ...prev, status: res.status, electricityToken: res.electricityToken, electricityUnits: res.electricityUnits } : prev));
          setCheckingToken(false);
          return;
        }
        if (res.status && !["processing", "pending", "initiated"].includes(res.status)) {
          // Resolved (e.g. failed and refunded) with no token to show — stop polling early.
          setSuccessData((prev) => (prev ? { ...prev, status: res.status } : prev));
          setCheckingToken(false);
          return;
        }
      } catch {
        // Transient — keep polling until the attempt budget runs out.
      }
    }
    setCheckingToken(false);
  };

  const handlePayClick = (e) => {
    e.preventDefault();
    setError("");
    const amt = isCable ? parseFloat(selectedPlan?.variation_amount || 0) : parseFloat(form.amount);
    if (!amt) return;
    if (isElectricity && amt < ELECTRICITY_MIN_AMOUNT) {
      setError(`Minimum electricity amount is ₦${ELECTRICITY_MIN_AMOUNT.toLocaleString()}.`);
      return;
    }
    if (!form.phone || form.phone.length < 10) { setError("Enter a valid phone number."); return; }
    if ((isCable || isElectricity) && !verifiedAccountName) {
      setError(`Could not verify this ${isCable ? "smartcard" : "meter"} number. Check it and try again.`);
      return;
    }
    if (amt + fee > balance) { setError("Insufficient balance. Please deposit more funds."); return; }

    if (!userData?.hasPin) {
      navigate("/set-pin", { state: { returnTo: "/bills" } });
      return;
    }
    setPinError("");
    setShowPinModal(true);
  };

  const handlePinConfirm = async (pin) => {
    const amt = isCable ? parseFloat(selectedPlan?.variation_amount || 0) : parseFloat(form.amount);
    setLoading(true);
    setPinError("");
    try {
      const result = await api.post("/vtu/bill", {
        billType: selectedType.id,
        provider: form.provider,
        meterNumber: form.meterNumber,
        smartCardNumber: form.meterNumber,
        amount: amt,
        meterType: form.meterType || "prepaid",
        variationCode: isCable ? selectedPlan?.variation_code : "",
        phone: form.phone,
        accountName: verifiedAccountName || undefined,
        address: isElectricity ? elecVerify?.address || undefined : undefined,
        couponCode: couponCode.trim() || undefined,
        pin,
      });
      await fetchUserData(user.uid);

      // Fire-and-forget, same reasoning as Recharge.jsx — a failed save
      // shouldn't undo a purchase that already succeeded.
      if (saveBeneficiary) {
        api
          .post("/beneficiaries", {
            type: isCable ? "cable" : "electricity",
            label: beneficiaryLabel.trim() || form.meterNumber,
            provider: form.provider,
            ...(isCable ? { smartCardNumber: form.meterNumber } : { meterNumber: form.meterNumber, meterType: form.meterType }),
          })
          .catch(() => {});
      }

      setSuccessData(result);
      setPaidAmount(result.amountCharged ?? amt);
      setShowPinModal(false);
      setSuccess(true);

      if (isElectricity && !result.electricityToken && result.reference) {
        pollForToken(result.reference);
      }
    } catch (err) {
      console.error("Bill pay error:", err);
      setPinError(err.message?.includes("Insufficient")
        ? "Insufficient balance. Please deposit more funds."
        : err.message || "Bill payment failed. Please try again.");
    }
    setLoading(false);
  };

  const reset = () => {
    setSuccess(false); setSuccessData(null); setPaidAmount(0);
    setSelectedType(null); setForm({ provider: "", meterNumber: "", amount: "", meterType: "prepaid", phone: userData?.phone || "" }); setError("");
    setSelectedPlan(null); setCablePlans([]);
    setCableVerify(null); setElecVerify(null); setCouponCode("");
    setCheckingToken(false); setTokenPollAttempted(false);
    if (saveBeneficiary) setBeneficiaryRefresh((n) => n + 1);
    setSaveBeneficiary(false); setBeneficiaryLabel("");
  };

  return (
    <DashboardLayout>
      <div className="p-5 lg:p-8 max-w-2xl">
        <div className="mb-7">
          <h1 className="font-syne font-bold text-ink text-2xl">Pay Bills</h1>
          <p className="text-ink/40 font-dm text-sm mt-1">Electricity, cable TV, and more — paid from your wallet</p>
        </div>

        {success ? (
          <div className="card-flat p-10 flex flex-col items-center text-center gap-5">
            {successData?.status === "pending" ? (
              <div className="w-20 h-20 rounded-full bg-yellow-400/15 border-2 border-yellow-400/30 flex items-center justify-center">
                <FiClock size={36} className="text-yellow-500" />
              </div>
            ) : (
              <div className="w-20 h-20 rounded-full bg-orange-400/15 border-2 border-orange-400/30 flex items-center justify-center">
                <FiCheckCircle size={36} className="text-orange-400" />
              </div>
            )}
            <div>
              <h2 className="font-syne font-bold text-ink text-xl mb-2">
                {successData?.status === "pending" ? "Payment Processing" : "Bill Paid!"}
              </h2>
              <p className="text-ink/60 font-dm text-sm">
                <span className="text-orange-400 font-bold">{formatNaira(paidAmount)}</span>{" "}
                {successData?.status === "pending" ? "is being processed for" : "paid to"} {form.provider}
              </p>
              {successData?.confirmedName && (
                <p className="text-ink/60 font-dm text-sm mt-1">
                  Confirmed for <span className="text-ink font-semibold">{successData.confirmedName}</span>
                </p>
              )}
              {successData?.status === "pending" && (
                <p className="text-ink/40 font-dm text-xs mt-2">
                  This can take a few minutes to confirm. We'll update your transaction automatically — no need to try again.
                </p>
              )}
              {successData?.electricityToken ? (
                <div className="mt-3 bg-iris/10 border border-iris/20 rounded-xl px-4 py-3">
                  <p className="text-ink/50 font-dm text-xs mb-1">Electricity Token</p>
                  <p className="text-iris font-syne font-bold text-lg tracking-widest">{successData.electricityToken}</p>
                  {successData.electricityUnits && (
                    <p className="text-ink/40 font-dm text-xs mt-1">{successData.electricityUnits} units</p>
                  )}
                  <p className="text-ink/35 font-dm text-xs mt-1">Enter this token on your meter</p>
                </div>
              ) : checkingToken ? (
                <div className="mt-3 bg-surface border border-line rounded-xl px-4 py-3 flex items-center gap-2.5">
                  <FiLoader size={14} className="text-iris animate-spin shrink-0" />
                  <p className="text-ink/50 font-dm text-xs">Fetching your token — usually just a few seconds...</p>
                </div>
              ) : tokenPollAttempted ? (
                <p className="text-ink/40 font-dm text-xs mt-3">
                  Still confirming with the provider — your token will appear in{" "}
                  <Link to="/transactions" className="text-iris hover:underline">Transaction History</Link> once ready.
                </p>
              ) : null}
            </div>
            <div className="w-full bg-surface border border-line rounded-2xl px-5 py-4 flex justify-between">
              <span className="text-ink/50 font-dm text-sm">Remaining Balance</span>
              <span className="text-ink font-syne font-bold">{formatNaira(userData?.balance ?? 0)}</span>
            </div>
            <button onClick={reset} className="btn-iris w-full">Pay Another Bill</button>
          </div>
        ) : (
          <>
            {/* Bill type selector */}
            {!selectedType && (
              <div>
                <h2 className="font-syne font-semibold text-ink text-base mb-4">Select Bill Type</h2>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {BILL_TYPES.map((bt) => (
                    <button key={bt.id} onClick={() => setSelectedType(bt)}
                      className="card-flat p-6 flex flex-col items-center gap-4 hover:border-orange-400/40 hover:bg-orange-400/5 transition-all duration-200 group">
                      <span className="text-4xl group-hover:scale-110 transition-transform duration-200">{bt.icon}</span>
                      <span className="text-ink font-dm text-sm font-semibold">{bt.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {selectedType && (
              <div className="card-flat p-6">
                <div className="flex items-center gap-3 pb-5 mb-5 border-b border-line">
                  <span className="text-3xl">{selectedType.icon}</span>
                  <div>
                    <h2 className="font-syne font-semibold text-ink text-base">{selectedType.label}</h2>
                    <button onClick={() => { setSelectedType(null); setError(""); }}
                      className="text-iris font-dm text-xs hover:underline">← Change bill type</button>
                  </div>
                </div>

                {/* Balance */}
                <div className={`${balance === 0 ? "bg-red-500/8 border-red-500/20" : "bg-orange-400/8 border-orange-400/20"} border rounded-2xl px-5 py-4 mb-5 flex items-center justify-between`}>
                  <div>
                    <p className="text-ink/50 font-dm text-xs uppercase tracking-wider mb-1">Wallet Balance</p>
                    <p className={`font-syne font-bold text-xl ${balance === 0 ? "text-red-400" : "text-orange-400"}`}>{formatNaira(balance)}</p>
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

                <form onSubmit={handlePayClick} className="flex flex-col gap-4">
                  {/* Provider buttons */}
                  <div>
                    <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Provider</label>
                    <div className="flex flex-col gap-2">
                      {providerOptions.map((p) => (
                        <button key={p.value} type="button" onClick={() => setForm(prev => ({ ...prev, provider: p.value }))}
                          className={`flex items-center justify-between px-4 py-3.5 rounded-xl border font-dm text-sm transition-all duration-200 ${
                            form.provider === p.value
                              ? "bg-orange-400/15 border-orange-400/40 text-orange-400 font-semibold"
                              : "bg-surface border-line text-ink hover:bg-line hover:border-iris/30"
                          }`}>
                          {p.label} {form.provider === p.value && <span>✓</span>}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Meter type (electricity only) */}
                  {selectedType.id === "electricity" && (
                    <div>
                      <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Meter Type</label>
                      <div className="flex gap-2">
                        {["prepaid", "postpaid"].map((mt) => (
                          <button key={mt} type="button" onClick={() => setForm(p => ({ ...p, meterType: mt }))}
                            className={`flex-1 py-3 rounded-xl font-dm text-sm font-semibold capitalize border transition-all duration-200 ${
                              form.meterType === mt ? "bg-orange-400/15 border-orange-400/40 text-orange-400" : "bg-surface border-line text-ink/60 hover:text-ink"
                            }`}>
                            {mt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">
                      {selectedType.id === "electricity" ? "Meter Number" : selectedType.id === "cable" ? "Smart Card / IUC Number" : "Account / Customer ID"}
                    </label>
                    {(isCable || isElectricity) && (
                      <BeneficiaryChips
                        type={isCable ? "cable" : "electricity"}
                        refreshKey={beneficiaryRefresh}
                        selectedKey={null}
                        onSelect={(b) => setForm((p) => ({
                          ...p,
                          provider: b.provider,
                          meterNumber: b.smartCardNumber || b.meterNumber,
                          meterType: b.meterType || p.meterType,
                        }))}
                      />
                    )}
                    <input type="text" value={form.meterNumber} onChange={handleChange("meterNumber")}
                      className="input-field-light text-base" placeholder="Enter your number" required />
                    {form.provider && form.meterNumber.length >= 10 && (
                      <div className="flex items-center gap-2 mt-2.5">
                        <label className="flex items-center gap-2 cursor-pointer select-none shrink-0">
                          <input type="checkbox" checked={saveBeneficiary}
                            onChange={(e) => setSaveBeneficiary(e.target.checked)}
                            className="w-4 h-4 rounded accent-iris" />
                          <span className="text-ink/50 font-dm text-xs whitespace-nowrap">Save this number</span>
                        </label>
                        {saveBeneficiary && (
                          <input type="text" value={beneficiaryLabel}
                            onChange={(e) => setBeneficiaryLabel(e.target.value)}
                            placeholder="Nickname" maxLength={40}
                            className="input-field-light text-xs py-1.5 px-2.5 flex-1 min-w-0" />
                        )}
                      </div>
                    )}
                    {isCable && form.meterNumber.length >= 10 && (
                      verifyLoading ? (
                        <p className="text-ink/40 font-dm text-xs mt-2">Verifying smartcard...</p>
                      ) : cableVerify?.customerName ? (
                        <div className="bg-iris/10 border border-iris/20 rounded-xl px-4 py-2.5 mt-2">
                          <p className="text-ink/50 font-dm text-[11px] mb-0.5">Verified Account</p>
                          <p className="text-iris font-syne font-semibold text-sm">{cableVerify.customerName}</p>
                        </div>
                      ) : (
                        <div className="bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2.5 mt-2">
                          <p className="text-red-400 font-dm text-xs">
                            Could not verify this smartcard number. Check it and try again.
                          </p>
                        </div>
                      )
                    )}
                    {isElectricity && form.meterNumber.length >= 10 && (
                      verifyLoading ? (
                        <p className="text-ink/40 font-dm text-xs mt-2">Verifying meter...</p>
                      ) : elecVerify?.customerName ? (
                        <div className="bg-iris/10 border border-iris/20 rounded-xl px-4 py-2.5 mt-2">
                          <p className="text-ink/50 font-dm text-[11px] mb-0.5">Verified Meter Owner</p>
                          <p className="text-iris font-syne font-semibold text-sm">{elecVerify.customerName}</p>
                          {elecVerify.address && <p className="text-ink/40 font-dm text-xs mt-0.5">{elecVerify.address}</p>}
                        </div>
                      ) : (
                        <div className="bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-2.5 mt-2">
                          <p className="text-red-400 font-dm text-xs">
                            Could not verify this meter number. Check it and try again.
                          </p>
                        </div>
                      )
                    )}
                  </div>

                  <div>
                    <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Phone Number</label>
                    <input type="tel" value={form.phone} onChange={handleChange("phone")}
                      className="input-field-light text-base" placeholder="08012345678" maxLength={11} required />
                  </div>

                  {isCable ? (
                    <div>
                      <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Select Bouquet</label>
                      {!form.provider ? (
                        <p className="text-ink/40 font-dm text-sm">Select a provider first</p>
                      ) : plansLoading ? (
                        <div className="flex items-center gap-2 text-ink/40 font-dm text-sm py-4">
                          <FiLoader size={15} className="animate-spin" /> Loading bouquets...
                        </div>
                      ) : plansError ? (
                        <p className="text-red-400 font-dm text-sm">{plansError}</p>
                      ) : cablePlans.length === 0 ? (
                        <p className="text-ink/40 font-dm text-sm">No bouquets available for this provider right now.</p>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 max-h-64 overflow-y-auto pr-1">
                          {cablePlans.map((plan) => (
                            <button key={plan.variation_code} type="button"
                              onClick={() => setSelectedPlan(plan)}
                              className={`flex items-center justify-between px-4 py-3 rounded-xl border font-dm text-sm transition-all duration-200 ${
                                selectedPlan?.variation_code === plan.variation_code
                                  ? "bg-orange-400/15 border-orange-400/40 text-orange-400"
                                  : "bg-surface border-line text-ink hover:bg-line hover:border-iris/30"
                              }`}>
                              <span>{plan.name}</span>
                              <span className="font-syne font-bold">{formatNaira(parseFloat(plan.variation_amount))}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      <ProviderCustomerCare />
                    </div>
                  ) : (
                    <div>
                      <label className="text-ink/80 font-dm text-sm font-medium mb-2 flex items-baseline justify-between">
                        <span>Amount (₦)</span>
                        <span className="text-ink/35 font-normal text-xs">Min. ₦{ELECTRICITY_MIN_AMOUNT.toLocaleString()}</span>
                      </label>
                      <div className="relative">
                        <span className="absolute left-4 top-1/2 -translate-y-1/2 text-ink/60 font-syne font-bold text-base">₦</span>
                        <input type="number" value={form.amount} onChange={handleChange("amount")}
                          className="input-field-light pl-9 text-base" placeholder={String(ELECTRICITY_MIN_AMOUNT)} min={ELECTRICITY_MIN_AMOUNT} required />
                      </div>
                      {form.amount && parseFloat(form.amount) < ELECTRICITY_MIN_AMOUNT && (
                        <p className="text-red-400 font-dm text-xs mt-1.5">Minimum electricity amount is ₦{ELECTRICITY_MIN_AMOUNT.toLocaleString()}.</p>
                      )}
                    </div>
                  )}

                  <div>
                    <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">
                      Coupon Code <span className="text-ink/35 font-normal">(optional)</span>
                    </label>
                    <input type="text" value={couponCode} onChange={(e) => setCouponCode(e.target.value)}
                      className="input-field-light text-base uppercase" placeholder="Have a code?" maxLength={20} />
                  </div>

                  {fee > 0 && (
                    <p className="text-ink/40 font-dm text-xs -mt-1">Fee: {formatNaira(fee)} · Total: {formatNaira(totalAmount)}</p>
                  )}

                  <button type="submit" disabled={loading || !form.provider || !form.phone || (isCable && !selectedPlan) || ((isCable || isElectricity) && !verifiedAccountName) || (isElectricity && parseFloat(form.amount || 0) < ELECTRICITY_MIN_AMOUNT)}
                    className="btn-iris mt-2 flex items-center justify-center gap-2 py-4 text-base disabled:opacity-60">
                    {loading ? "Processing..." : `Pay ${displayAmount ? formatNaira(totalAmount) : "Bill"} from Wallet`}
                  </button>

                  <p className="text-ink/30 font-dm text-xs text-center">
                    Delivered instantly · Charged from your wallet balance
                  </p>
                </form>
              </div>
            )}
          </>
        )}

        {showPinModal && (
          <PinConfirmModal
            title="Confirm Payment"
            amount={totalAmount}
            balance={balance}
            summary={[
              { label: "Provider", value: form.provider },
              { label: isCable ? "Smart Card Number" : "Meter Number", value: form.meterNumber },
              isCable ? { label: "Bouquet", value: selectedPlan?.name } : { label: "Meter Type", value: form.meterType },
              { label: "Account Name", value: verifiedAccountName },
            ].filter((row) => row.value)}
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

export default Bills;
