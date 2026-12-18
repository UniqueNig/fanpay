import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { FiCheckCircle, FiAlertCircle, FiLoader, FiClock, FiUser, FiCheck } from "react-icons/fi";
import DashboardLayout from "../components/DashboardLayout";
import PinConfirmModal from "../components/PinConfirmModal";
import { useAuth } from "../context/AuthContext";
import { api } from "../api";
import { formatNaira } from "../utils/helpers";

// Fund a betting wallet (Bet9ja, SportyBet, ...) through TopUpHubb — see
// server/src/routes/vtu.js. The account is verified first so the customer
// sees whose wallet they're funding before paying.
const QUICK_AMOUNTS = [500, 1000, 2000, 5000, 10000];
// The server lists popular brands first; these get buttons, the rest a dropdown.
const FEATURED_COUNT = 6;

const Betting = () => {
  const { user, userData, fetchUserData } = useAuth();
  const navigate = useNavigate();
  const [options, setOptions] = useState(null);
  const [optionsError, setOptionsError] = useState("");
  const [company, setCompany] = useState(null);
  const [userId, setUserId] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState(false);
  // TopUpHubb may confirm an account without telling us the holder's name.
  const [accountName, setAccountName] = useState("");
  const [verifyError, setVerifyError] = useState("");
  const [amount, setAmount] = useState("");
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinError, setPinError] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null); // { status, amount, accountName }
  const balance = userData?.balance ?? 0;

  useEffect(() => {
    api.get("/vtu/betting/options").then(setOptions).catch(() => setOptionsError("Couldn't load betting options. Refresh to try again."));
  }, []);

  // Any change to the account details invalidates a previous verification.
  const changeAccount = (nextCompany, nextUserId) => {
    setCompany(nextCompany);
    setUserId(nextUserId);
    setVerified(false);
    setAccountName("");
    setVerifyError("");
  };

  const verify = async () => {
    if (!company || userId.trim().length < 3) return;
    setVerifying(true);
    setVerifyError("");
    try {
      const res = await api.get(`/vtu/verify-betting/${company.code}/${encodeURIComponent(userId.trim())}`);
      setVerified(true);
      setAccountName(res.customerName || "");
    } catch (err) {
      setVerifyError(err.message || "We couldn't find that betting account.");
    }
    setVerifying(false);
  };

  const fee = options?.fee || 0;
  const minAmount = options?.minAmount || 100;
  const amountNum = Math.floor(Number(amount) || 0);
  const total = amountNum + fee;
  const amountValid = amountNum >= minAmount;

  const handlePayClick = (e) => {
    e.preventDefault();
    setError("");
    if (!company || !verified || !amountValid) return;
    if (total > balance) return setError("Insufficient balance. Please deposit more funds.");
    if (!userData?.hasPin) return navigate("/set-pin", { state: { returnTo: "/betting" } });
    setPinError("");
    setShowPinModal(true);
  };

  const handlePinConfirm = async (pin) => {
    setLoading(true);
    setPinError("");
    try {
      const res = await api.post("/vtu/betting", { company: company.code, userId: userId.trim(), amount: amountNum, pin });
      await fetchUserData(user.uid);
      setShowPinModal(false);
      setResult({ status: res.status, amount: amountNum, accountName: res.accountName || accountName });
    } catch (err) {
      setPinError(err.message?.includes("Insufficient") ? "Insufficient balance. Please deposit more funds." : err.message || "Top-up failed. Please try again.");
    }
    setLoading(false);
  };

  const reset = () => {
    setResult(null); setCompany(null); setUserId(""); setAmount(""); setAccountName(""); setError("");
  };

  const hiddenInApp = options && Capacitor.isNativePlatform() && !options.showInApp;

  return (
    <DashboardLayout>
      <div className="p-5 lg:p-8 max-w-lg">
        <div className="mb-7">
          <h1 className="font-syne font-bold text-ink text-2xl">Fund Betting Wallet</h1>
          <p className="text-ink/40 font-dm text-sm mt-1">Top up Bet9ja, SportyBet and more, charged from your wallet</p>
        </div>

        {optionsError ? (
          <div className="card-flat p-6 text-red-400 font-dm text-sm">{optionsError}</div>
        ) : !options ? (
          <div className="card-flat p-8 flex items-center justify-center gap-2 text-ink/40 font-dm text-sm"><FiLoader className="animate-spin" /> Loading...</div>
        ) : hiddenInApp ? (
          <div className="card-flat p-6 text-ink/60 font-dm text-sm">Betting top-ups are available on the FanFi website.</div>
        ) : !options.enabled ? (
          <div className="card-flat p-6 text-ink/60 font-dm text-sm">Betting top-ups are temporarily unavailable. Please check back later.</div>
        ) : result ? (
          <div className="card-flat p-10 flex flex-col items-center text-center gap-5">
            <div className={`w-20 h-20 rounded-full flex items-center justify-center border-2 ${result.status === "successful" ? "bg-iris/15 border-iris/40" : "bg-gold/15 border-gold/40"}`}>
              {result.status === "successful" ? <FiCheckCircle size={36} className="text-iris" /> : <FiClock size={36} className="text-gold" />}
            </div>
            <div>
              <h2 className="font-syne font-bold text-ink text-xl mb-2">{result.status === "successful" ? "Wallet Funded!" : "Top-up Being Confirmed"}</h2>
              <p className="text-ink/60 font-dm text-sm">
                <span className="font-bold text-ink">{formatNaira(result.amount)}</span> to {company?.name} · {userId}
                {result.accountName ? <> ({result.accountName})</> : null}
              </p>
              {result.status !== "successful" && (
                <p className="text-ink/45 font-dm text-xs mt-3">
                  We're confirming this with the provider. If it doesn't go through, the money is returned to your FanFi wallet.
                </p>
              )}
            </div>
            <div className="w-full bg-surface border border-line rounded-2xl px-5 py-4 flex justify-between">
              <span className="text-ink/50 font-dm text-sm">Remaining Balance</span>
              <span className="text-ink font-syne font-bold">{formatNaira(userData?.balance ?? 0)}</span>
            </div>
            <button onClick={reset} className="btn-iris w-full">Fund Another Wallet</button>
          </div>
        ) : (
          <div className="card-flat p-6">
            <div className={`${balance === 0 ? "bg-red-500/8 border-red-500/20" : "bg-gold/8 border-gold/20"} border rounded-2xl px-5 py-4 mb-5 flex items-center justify-between`}>
              <div>
                <p className="text-ink/50 font-dm text-xs uppercase tracking-wider mb-1">Wallet Balance</p>
                <p className={`font-syne font-bold text-xl ${balance === 0 ? "text-red-400" : "text-gold"}`}>{formatNaira(balance)}</p>
              </div>
              {balance === 0 && <Link to="/deposit" className="text-iris font-dm text-xs border border-iris/30 rounded-xl px-3 py-1.5 hover:bg-iris/10 transition-colors">Add funds →</Link>}
            </div>

            {error && (
              <div className="flex items-center gap-2 bg-red-500/10 border border-red-500/25 rounded-xl px-4 py-3 mb-4">
                <FiAlertCircle size={15} className="text-red-400 flex-shrink-0" />
                <p className="text-red-400 font-dm text-sm">{error}</p>
              </div>
            )}

            <form onSubmit={handlePayClick} className="flex flex-col gap-5">
              <div>
                <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Betting Company</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {options.companies.slice(0, FEATURED_COUNT).map((c) => (
                    <button key={c.code} type="button" onClick={() => changeAccount(c, userId)}
                      className={`py-3.5 px-3 rounded-xl font-syne font-bold text-sm border-2 transition-all duration-200 ${
                        company?.code === c.code ? "border-iris/60 bg-iris/15 text-iris" : "border-line bg-surface hover:bg-line text-ink/60"}`}>
                      {c.name}
                    </button>
                  ))}
                </div>
                {options.companies.length > FEATURED_COUNT && (
                  <select
                    value={options.companies.slice(FEATURED_COUNT).some((c) => c.code === company?.code) ? company.code : ""}
                    onChange={(e) => changeAccount(options.companies.find((c) => c.code === e.target.value) || null, userId)}
                    className="input-field-light text-sm mt-2.5">
                    <option value="">Other company...</option>
                    {options.companies.slice(FEATURED_COUNT).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
                  </select>
                )}
              </div>

              <div>
                <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Betting User ID</label>
                <div className="flex gap-2">
                  <input value={userId} onChange={(e) => changeAccount(company, e.target.value)} onBlur={verify}
                    className="input-field-light text-base flex-1" placeholder="Your account ID on the betting site" maxLength={40} required />
                  <button type="button" onClick={verify} disabled={!company || userId.trim().length < 3 || verifying || verified}
                    className="shrink-0 font-dm text-sm font-medium text-iris border border-iris/30 rounded-xl px-4 hover:bg-iris/10 disabled:opacity-50">
                    {verifying ? <FiLoader className="animate-spin" /> : verified ? "Verified" : "Verify"}
                  </button>
                </div>
                {!company && userId && <p className="text-ink/40 font-dm text-xs mt-2">Select a betting company first.</p>}
                {verified && (accountName ? (
                  <p className="flex items-center gap-1.5 text-iris font-dm text-sm mt-2"><FiUser size={14} /> Funding: <span className="font-semibold">{accountName}</span></p>
                ) : (
                  <p className="flex items-center gap-1.5 text-iris font-dm text-sm mt-2"><FiCheck size={14} /> {company?.name} account verified</p>
                ))}
                {verifyError && <p className="text-red-400 font-dm text-xs mt-2">{verifyError}</p>}
              </div>

              <div>
                <label className="text-ink/80 font-dm text-sm font-medium mb-2 block">Amount</label>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 mb-2.5">
                  {QUICK_AMOUNTS.map((a) => (
                    <button key={a} type="button" onClick={() => setAmount(String(a))}
                      className={`py-2.5 rounded-xl font-dm text-sm border transition-colors ${amountNum === a ? "bg-iris/15 border-iris/40 text-iris" : "bg-surface border-line text-ink/60 hover:bg-line"}`}>
                      {formatNaira(a).replace(/\.00$/, "")}
                    </button>
                  ))}
                </div>
                <input type="number" inputMode="numeric" min={minAmount} step="1" value={amount} onChange={(e) => setAmount(e.target.value)}
                  className="input-field-light text-base" placeholder={`Or enter an amount (min ${formatNaira(minAmount).replace(/\.00$/, "")})`} />
                {fee > 0 && amountValid && (
                  <p className="text-ink/40 font-dm text-xs mt-2">{formatNaira(fee)} fee · You pay {formatNaira(total)}</p>
                )}
              </div>

              <button type="submit" disabled={loading || !company || !verified || !amountValid || total > balance}
                className="btn-iris flex items-center justify-center gap-2 py-4 text-base disabled:opacity-50 disabled:cursor-not-allowed">
                {loading ? "Processing..." : `Pay ${amountValid ? formatNaira(total) : ""} from Wallet`}
              </button>
              <p className="text-ink/30 font-dm text-xs text-center">Double-check the user ID is yours. Funds sent to the wrong account can't be reversed.</p>
            </form>
          </div>
        )}

        {showPinModal && (
          <PinConfirmModal
            title="Confirm Top-up"
            amount={total}
            summary={[
              { label: "Company", value: company?.name },
              { label: "User ID", value: userId.trim() },
              { label: "Account", value: accountName || "Verified" },
              ...(fee > 0 ? [{ label: "Fee", value: formatNaira(fee) }] : []),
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

export default Betting;
