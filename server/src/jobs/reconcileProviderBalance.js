import cron from "node-cron";
import { maskawasubBalance } from "../services/maskawasub.js";
import { setsubBalance } from "../services/setsub.js";
import { ProviderBalanceCheck } from "../models/ProviderBalanceCheck.js";
import { Transaction } from "../models/Transaction.js";
import { SystemLog } from "../models/SystemLog.js";
import { sendBalanceDiscrepancyAlert, sendReconciliationDigest, resolveAdminAlertEmail } from "../services/email.js";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// A rogue insider with backend access at a VTU provider doesn't need to
// crack anyone's password — they can trigger purchases directly against
// the provider account FanFi already trusts with a prepaid balance. FanFi
// has no visibility into the provider's own transaction log (Maskawasub
// exposes no such endpoint — confirmed by reading their full doc set), so
// the only signal available is: does the balance drop match what FanFi's
// OWN records say was actually spent? A gap means something was charged
// that FanFi never authorized or recorded.
//
// Deliberately one-directional — a balance that dropped LESS than expected,
// or went up, is presumably a manual top-up, not a red flag, and this can't
// tell top-ups apart from spend without a provider transaction-history API
// it doesn't have. That's a real limitation, not a bug: this catches money
// leaving unexpectedly, not every possible discrepancy.
const TOLERANCE_NAIRA = 50;

async function checkProvider(provider, getBalance, referencePattern) {
  const { balance: currentBalance } = await getBalance();
  const existing = await ProviderBalanceCheck.findOne({ provider });

  if (!existing) {
    // First run ever — nothing to compare against yet, just establish the baseline.
    await ProviderBalanceCheck.create({ provider, lastBalance: currentBalance, lastCheckedAt: new Date() });
    return;
  }

  const { lastBalance, lastCheckedAt } = existing;

  // Electricity has no buying/selling spread (face value passes straight
  // through — see routes/vtu.js's /bill route) so it never sets
  // meta.buyingPrice the way airtime/data/cable/exam do; it's what FanFi
  // actually gets charged for that purchase, same role buyingPrice plays
  // for the others. Falls back to it via $ifNull rather than a separate
  // matcher so electricity's real cost isn't silently excluded from
  // Setsub's expected-spend total (it moved here 2026-08-11, alongside
  // airtime/cable/WAEC/JAMB — Maskawasub's DATA-only pattern never needed
  // this, every data purchase already sets buyingPrice).
  const [spendAgg] = await Transaction.aggregate([
    {
      $match: {
        type: "debit",
        reference: { $regex: referencePattern },
        createdAt: { $gte: lastCheckedAt },
        $or: [{ "meta.buyingPrice": { $exists: true } }, { "meta.billType": "electricity" }],
      },
    },
    { $group: { _id: null, total: { $sum: { $ifNull: ["$meta.buyingPrice", "$meta.amount"] } } } },
  ]);
  const expectedSpend = spendAgg?.total || 0;

  const actualDrop = lastBalance - currentBalance;
  const unexplainedDrop = actualDrop - expectedSpend;

  if (unexplainedDrop > TOLERANCE_NAIRA) {
    const to = await resolveAdminAlertEmail();
    if (to) {
      await sendBalanceDiscrepancyAlert(to, {
        provider, lastBalance, currentBalance, expectedSpend, unexplainedDrop,
        windowStart: lastCheckedAt,
      });
    }
    await SystemLog.create({
      level: "warn", source: "balanceReconciliation",
      message: `${provider}: unexplained drop of ₦${unexplainedDrop.toFixed(2)} (balance ₦${lastBalance}→₦${currentBalance}, recorded spend ₦${expectedSpend}) — alert ${to ? `sent to ${to}` : "SKIPPED, no admin alert email configured"}.`,
    }).catch(() => {});
  } else {
    await SystemLog.create({
      level: "info", source: "balanceReconciliation",
      message: `${provider}: balance ₦${lastBalance}→₦${currentBalance}, recorded spend ₦${expectedSpend} — within tolerance.`,
    }).catch(() => {});

    // Routine "all clear" digest — separate from the alert above, sent at
    // most once/day so the admin alert address hears from this job even on
    // days nothing went wrong, not only when something did.
    const dueForDigest = !existing.lastSummaryEmailAt || (Date.now() - existing.lastSummaryEmailAt.getTime()) >= ONE_DAY_MS;
    if (dueForDigest) {
      const to = await resolveAdminAlertEmail();
      if (to) {
        await sendReconciliationDigest(to, [{ provider, currentBalance, expectedSpend }]);
        existing.lastSummaryEmailAt = new Date();
      }
    }
  }

  existing.lastBalance = currentBalance;
  existing.lastCheckedAt = new Date();
  await existing.save();
}

export function startProviderBalanceReconciliation() {
  cron.schedule("0 * * * *", async () => {
    // Each provider in its own try/catch — one failing (e.g. Setsub's login
    // expiring) shouldn't skip checking the other.
    try {
      await checkProvider("maskawasub", maskawasubBalance, /^DATA-/);
    } catch (err) {
      console.error("Maskawasub balance reconciliation failed:", err.message);
      SystemLog.create({ level: "error", source: "balanceReconciliation", message: `maskawasub: ${err.message}` }).catch(() => {});
    }

    try {
      await checkProvider("setsub", setsubBalance, /^(AIR|BILL|EXAM)-/);
    } catch (err) {
      console.error("Setsub balance reconciliation failed:", err.message);
      SystemLog.create({ level: "error", source: "balanceReconciliation", message: `setsub: ${err.message}` }).catch(() => {});
    }
  });
}
