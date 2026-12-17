import React, { useEffect, useState } from "react";
import AdminLayout from "../../components/AdminLayout";
import { api } from "../../api";
import { FiAlertCircle, FiCheck, FiAlertTriangle } from "react-icons/fi";

const TABS = ["System Settings", "Services Control", "Pricing", "KYC Limits", "Rewards & Referrals"];

const Toggle = ({ on, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${on ? "bg-iris" : "bg-line"}`}
  >
    <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${on ? "left-5" : "left-0.5"}`} />
  </button>
);

const AdminSettings = () => {
  const [tab, setTab] = useState(0);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await api.get("/admin/settings");
      setSettings(data.settings);
    } catch (err) {
      setError(err.message || "Failed to load settings.");
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const save = async (patch) => {
    setSaving(true);
    setSaved(false);
    const next = { ...settings, ...patch };
    setSettings(next);
    try {
      await api.post("/admin/settings", patch);
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setError(err.message || "Failed to save.");
    }
    setSaving(false);
  };

  const services = settings?.servicesEnabled || {};
  const appFeatures = settings?.appFeatures || {};
  const pricing = settings?.pricing || {};
  const general = settings?.general || {};
  const kyc = settings?.kyc || {};
  const welcomeBonus = settings?.welcomeBonus || {};
  const referral = settings?.referral || {};
  const announcement = settings?.announcement || {};

  return (
    <AdminLayout>
      <div className="p-5 lg:p-8 max-w-2xl">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h1 className="font-syne font-bold text-ink text-2xl">Settings</h1>
            <p className="text-ink/40 font-dm text-sm mt-1">System settings, service toggles, and pricing</p>
          </div>
          {saved && <span className="flex items-center gap-1.5 text-iris font-dm text-xs"><FiCheck size={13} /> Saved</span>}
        </div>

        <div className="flex gap-2 mb-6">
          {TABS.map((t, i) => (
            <button key={t} onClick={() => setTab(i)} className={`px-4 py-2 rounded-xl font-dm text-sm border transition-colors ${tab === i ? "bg-iris/15 text-iris border-iris/25" : "text-ink/50 border-line hover:text-ink"}`}>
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

        {loading || !settings ? (
          <div className="card-flat p-8 text-center text-ink/35 font-dm text-sm">Loading settings...</div>
        ) : tab === 0 ? (
          <div className="card-flat p-6 flex flex-col gap-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-ink font-dm text-sm font-medium">Maintenance Mode</p>
                <p className="text-ink/35 font-dm text-xs">Blocks new deposits/transfers app-wide when on</p>
              </div>
              <Toggle on={settings.maintenanceMode} onClick={() => save({ maintenanceMode: !settings.maintenanceMode })} />
            </div>
            {settings.maintenanceMode && (
              <div className="flex items-start gap-2 bg-yellow-500/10 border border-yellow-500/20 rounded-xl px-3 py-2.5">
                <FiAlertTriangle className="text-yellow-400 mt-0.5 shrink-0" size={14} />
                <p className="text-yellow-400 font-dm text-xs">
                  Deposits, transfers, and VTU purchases are currently blocked app-wide.
                </p>
              </div>
            )}
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Support Email</label>
              <input className="input-field-light" defaultValue={general.supportEmail} onBlur={(e) => save({ general: { ...general, supportEmail: e.target.value } })} placeholder="faniyie9@gmail.com" />
            </div>
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Support Phone</label>
              <input className="input-field-light" defaultValue={general.supportPhone} onBlur={(e) => save({ general: { ...general, supportPhone: e.target.value } })} placeholder="+234..." />
            </div>
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Security Alert Email</label>
              <input className="input-field-light" defaultValue={general.adminAlertEmail} onBlur={(e) => save({ general: { ...general, adminAlertEmail: e.target.value } })} placeholder="Falls back to Support Email if blank" />
              <p className="text-ink/30 font-dm text-xs mt-1">Where provider-balance discrepancy alerts get sent — see Finance → API Wallet for context.</p>
            </div>
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Daily Email Cap</label>
              <input type="number" min="0" className="input-field-light" defaultValue={general.dailyEmailCap} onBlur={(e) => save({ general: { ...general, dailyEmailCap: Number(e.target.value) } })} />
              <p className="text-ink/30 font-dm text-xs mt-1">Safety margin under Resend's free-tier 100/day limit — every real send counts against this.</p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Min Transfer (₦)</label>
                <input type="number" className="input-field-light" defaultValue={general.minTransfer} onBlur={(e) => save({ general: { ...general, minTransfer: Number(e.target.value) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Max Transfer (₦)</label>
                <input type="number" className="input-field-light" defaultValue={general.maxTransfer} onBlur={(e) => save({ general: { ...general, maxTransfer: Number(e.target.value) } })} />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-line">
              <div>
                <p className="text-ink font-dm text-sm font-medium">Dashboard Announcement</p>
                <p className="text-ink/35 font-dm text-xs">Shown as a modal to every user on their dashboard until dismissed</p>
              </div>
              <Toggle on={announcement.enabled} onClick={() => save({ announcement: { ...announcement, enabled: !announcement.enabled } })} />
            </div>
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Title</label>
              <input className="input-field-light" defaultValue={announcement.title} onBlur={(e) => save({ announcement: { ...announcement, title: e.target.value } })} placeholder="e.g. Scheduled Maintenance" />
            </div>
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Message</label>
              <textarea className="input-field-light min-h-[90px] resize-none" defaultValue={announcement.body} onBlur={(e) => save({ announcement: { ...announcement, body: e.target.value } })} placeholder="What do you want users to see?" />
            </div>
            <p className="text-ink/30 font-dm text-xs -mt-2">
              A user who dismisses it won't see it again unless you edit the title or message — editing
              makes it reappear for everyone, even if they already closed the old version.
            </p>
          </div>
        ) : tab === 1 ? (
          <div className="card-flat p-6 flex flex-col gap-4">
            <p className="text-ink/30 font-dm text-xs mb-1">
              Turning a service off blocks that action for every user immediately.
            </p>
            {Object.entries(services).map(([key, val]) => (
              <div key={key} className="flex items-center justify-between">
                <p className="text-ink font-dm text-sm capitalize">{key}</p>
                <Toggle on={val} onClick={() => save({ servicesEnabled: { ...services, [key]: !val } })} />
              </div>
            ))}
            <div className="border-t border-line pt-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-ink font-dm text-sm">Show Betting in the Android app</p>
                <p className="text-ink/35 font-dm text-xs mt-0.5">
                  Off keeps Betting website-only. Google Play restricts apps that move money into gambling accounts,
                  so check its policy before turning this on.
                </p>
              </div>
              <Toggle on={!!appFeatures.betting} onClick={() => save({ appFeatures: { ...appFeatures, betting: !appFeatures.betting } })} />
            </div>
          </div>
        ) : tab === 2 ? (
          <div className="card-flat p-6 flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Transfer Fee (flat ₦)</label>
                <input type="number" className="input-field-light" defaultValue={pricing.transferFeeFlat} onBlur={(e) => save({ pricing: { ...pricing, transferFeeFlat: Number(e.target.value) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Transfer Fee (%)</label>
                <input type="number" step="0.1" className="input-field-light" defaultValue={pricing.transferFeePercent} onBlur={(e) => save({ pricing: { ...pricing, transferFeePercent: Number(e.target.value) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Paystack Deposit Fee (%)</label>
                <input type="number" step="0.1" className="input-field-light" defaultValue={pricing.paystackDepositFeePercent} onBlur={(e) => save({ pricing: { ...pricing, paystackDepositFeePercent: Number(e.target.value) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Betting Top-up Fee (flat ₦)</label>
                <input type="number" min="0" className="input-field-light" defaultValue={pricing.bettingFeeFlat ?? 0} onBlur={(e) => save({ pricing: { ...pricing, bettingFeeFlat: Math.max(0, Number(e.target.value) || 0) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Aspfiy Deposit Fee (%)</label>
                <input type="number" step="0.1" className="input-field-light" defaultValue={pricing.aspfiyDepositFeePercent} onBlur={(e) => save({ pricing: { ...pricing, aspfiyDepositFeePercent: Number(e.target.value) } })} />
              </div>
            </div>
            <p className="text-ink/30 font-dm text-xs">
              Transfer Fee is charged ON TOP of the amount (customer pays more) — coupon codes can discount
              it, capped so it never costs more than FanFi's own margin.
            </p>
            <p className="text-ink/30 font-dm text-xs">
              Paystack Deposit Fee is also charged ON TOP (customer pays amount + fee, wallet gets exactly
              the amount they asked for). Aspfiy Deposit Fee works the other way — Aspfiy settles a transfer
              minus their own cut with no way to see the exact figure via their API, so this is deducted
              from what actually arrives before crediting the wallet.
            </p>
            <p className="text-ink/30 font-dm text-xs">
              Airtime, data, cable, electricity, and exam pin pricing all live in{" "}
              <strong className="text-ink/50">Admin → Pricing Catalog</strong> instead — buying price vs.
              selling price per network/plan (or, for electricity, a shared percent-of-face-value rate),
              since the provider sells these below face value rather than charging a flat fee.
            </p>
          </div>
        ) : tab === 3 ? (
          <div className="card-flat p-6 flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Unverified: Per-Transaction Limit (₦)</label>
                <input type="number" className="input-field-light" defaultValue={kyc.unverifiedPerTransactionLimit} onBlur={(e) => save({ kyc: { ...kyc, unverifiedPerTransactionLimit: Number(e.target.value) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Unverified: Daily Limit (₦)</label>
                <input type="number" className="input-field-light" defaultValue={kyc.unverifiedDailyLimit} onBlur={(e) => save({ kyc: { ...kyc, unverifiedDailyLimit: Number(e.target.value) } })} />
              </div>
            </div>
            <p className="text-ink/30 font-dm text-xs">
              Applies only to airtime, data, cable, and electricity purchases — deposits and holding a
              balance are never limited. An account with an approved KYC submission is exempt from both
              caps entirely. This is the actual laundering-risk lever: unverified accounts can receive
              money freely, but turning it back into something resellable (airtime especially) is capped
              until identity is verified.
            </p>
          </div>
        ) : (
          <div className="card-flat p-6 flex flex-col gap-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-ink font-dm text-sm font-medium">Welcome Bonus</p>
                <p className="text-ink/35 font-dm text-xs">Locked until a new user verifies KYC, funds their wallet, and makes a purchase</p>
              </div>
              <Toggle on={welcomeBonus.enabled} onClick={() => save({ welcomeBonus: { ...welcomeBonus, enabled: !welcomeBonus.enabled } })} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Bonus Amount (₦)</label>
                <input type="number" className="input-field-light" defaultValue={welcomeBonus.amount} onBlur={(e) => save({ welcomeBonus: { ...welcomeBonus, amount: Number(e.target.value) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Minimum Funding to Qualify (₦)</label>
                <input type="number" className="input-field-light" defaultValue={welcomeBonus.minFunding} onBlur={(e) => save({ welcomeBonus: { ...welcomeBonus, minFunding: Number(e.target.value) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Hold Period After Qualifying (days)</label>
                <input type="number" min="0" className="input-field-light" defaultValue={welcomeBonus.holdDays} onBlur={(e) => save({ welcomeBonus: { ...welcomeBonus, holdDays: Number(e.target.value) } })} />
              </div>
            </div>
            <p className="text-ink/30 font-dm text-xs -mt-2">
              Once a user meets all 3 conditions, the bonus waits this many days before actually paying
              out — a buffer against a deposit being reversed right after qualifying. Set to 0 to pay
              out instantly.
            </p>
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Bonus Onboarding Message</label>
              <textarea className="input-field-light min-h-[70px] resize-none" defaultValue={welcomeBonus.onboardingMessage} onBlur={(e) => save({ welcomeBonus: { ...welcomeBonus, onboardingMessage: e.target.value } })} />
              <p className="text-ink/30 font-dm text-xs mt-1">Shown in the dashboard modal while the bonus is still locked — the checklist and amount render separately below it.</p>
            </div>
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Bonus Consumption Reminder</label>
              <textarea className="input-field-light min-h-[70px] resize-none" defaultValue={welcomeBonus.consumeMessage} onBlur={(e) => save({ welcomeBonus: { ...welcomeBonus, consumeMessage: e.target.value } })} />
              <p className="text-ink/30 font-dm text-xs mt-1">Shown once the bonus unlocks, alongside a countdown — a nudge only, nothing is ever reclaimed.</p>
            </div>
            <div>
              <label className="text-ink/60 font-dm text-xs mb-1.5 block">Days to Consume After Unlock</label>
              <input type="number" min="0" className="input-field-light" defaultValue={welcomeBonus.consumeWithinDays} onBlur={(e) => save({ welcomeBonus: { ...welcomeBonus, consumeWithinDays: Number(e.target.value) } })} />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-line">
              <div>
                <p className="text-ink font-dm text-sm font-medium">Referral Program</p>
                <p className="text-ink/35 font-dm text-xs">Referrer is paid once the person they referred unlocks their own welcome bonus</p>
              </div>
              <Toggle on={referral.enabled} onClick={() => save({ referral: { ...referral, enabled: !referral.enabled } })} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Referral Reward (₦)</label>
                <input type="number" className="input-field-light" defaultValue={referral.rewardAmount} onBlur={(e) => save({ referral: { ...referral, rewardAmount: Number(e.target.value) } })} />
              </div>
              <div>
                <label className="text-ink/60 font-dm text-xs mb-1.5 block">Max Auto-Approved Referrals per Referrer</label>
                <input type="number" min="0" className="input-field-light" defaultValue={referral.maxAutoPayouts} onBlur={(e) => save({ referral: { ...referral, maxAutoPayouts: Number(e.target.value) } })} />
              </div>
            </div>
            <p className="text-ink/30 font-dm text-xs -mt-2">
              Once a referrer has this many paid-out referrals, further ones are held for manual review
              (Marketing → Referral & Rewards) instead of auto-paying — a circuit breaker against
              multi-account farming. 0 = unlimited.
            </p>

            <p className="text-ink/30 font-dm text-xs">
              Toggling either program off only stops new grants at signup — a bonus or referral already
              in progress keeps working toward unlocking, it isn't revoked.
            </p>
          </div>
        )}
      </div>
    </AdminLayout>
  );
};

export default AdminSettings;
