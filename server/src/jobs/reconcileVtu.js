import cron from "node-cron";
import { Transaction } from "../models/Transaction.js";
import { User } from "../models/User.js";
import { creditWallet } from "../services/wallet.js";
import { maskawasubRequery } from "../services/maskawasub.js";
import { setsubFindTransaction } from "../services/setsub.js";
import { SystemLog } from "../models/SystemLog.js";

const PENDING_STATUSES = ["pending", "initiated", "processing"];
// VTpass used "delivered" for a completed purchase; Setsub uses
// "successful" (confirmed against its transaction-list rows, 2026-08-11) —
// both are kept here since DATA- transactions (still Maskawasub) report
// "successful" too.
const SUCCESS_STATUSES = ["successful", "delivered"];

// Refunds the wallet and records the final status — shared by both provider
// branches below so a genuine delivery failure (as opposed to "still
// pending") is handled identically regardless of which API reported it.
// creditWallet is idempotent on reference, so calling this twice for the
// same transaction (e.g. cron + manual requery both catching it) is safe.
async function applyFinalStatus(txn, status) {
  if (!SUCCESS_STATUSES.includes(status)) {
    const user = await User.findById(txn.userId);
    if (user) {
      await creditWallet(user.uid, txn.amount, txn.reference + "_refund", `Refund: ${txn.title}`, "↩️", {
        reason: "vtu_delivery_failed",
        originalReference: txn.reference,
      });
    }
  }
  txn.meta = { ...txn.meta, deliveryStatus: status };
  await txn.save();
}

// Which Maskawasub endpoint a transaction's status lives at — kept for
// DATA- transactions only now (2026-08-11: airtime moved to Setsub
// alongside electricity/cable/WAEC/JAMB, which already lived there).
function requeryKindFor(txn) {
  if (txn.reference.startsWith("DATA-")) return "data";
  return null;
}

// Re-queries a single VTU transaction against whichever provider handled it
// and reconciles it: marks delivered, or refunds the wallet if the provider
// ultimately reports failure. Shared by the automatic cron below and the
// admin "Requery" button (routes/adminVtuTransactions.js) — same logic
// either way, just a different trigger. Returns the fresh status, or null if
// the reference isn't a VTU transaction, has no recorded provider id yet, or
// is still pending.
//
// IMPORTANT, unresolved as of 2026-08-11: Setsub's sandbox transaction list
// showed `status: "failed"` permanently (never transitioning, over 2 minutes
// of polling) on every test purchase, while the same row's `desc` field said
// "Your transaction was successful" — a genuine contradiction, not a timing
// issue. `status` is trusted here (the semantically real field per Setsub's
// own data model; `desc` is free text, not meant to be parsed), which is
// almost certainly correct for real production purchases — but this
// specific behavior could not be confirmed against sandbox data, since
// Setsub's own docs say the sandbox "never delivers real value" and may
// simply never resolve to "successful" by design. Test carefully against a
// real, small production purchase before fully trusting this path — see the
// 2026-08-11/19 conversation this was built from.
export async function reconcileOneVtuTransaction(txn) {
  if (txn.reference.startsWith("AIR-") || txn.reference.startsWith("BILL-") || txn.reference.startsWith("EXAM-")) {
    // Setsub has no by-id/by-reference GET, only a full transaction list,
    // matched by request_id — which is just this transaction's own
    // reference (see routes/vtu.js, which sends it as `request_id` on
    // every purchase call). See services/setsub.js's setsubFindTransaction.
    const result = await setsubFindTransaction(txn.reference);
    const status = result?.status;
    if (!status || PENDING_STATUSES.includes(status)) return null; // still pending, or not found yet
    await applyFinalStatus(txn, status);
    return status;
  }

  const kind = requeryKindFor(txn);
  if (!kind) return null;

  // Set once the original purchase call returns (routes/vtu.js) — without
  // it there's nothing to look up. Genuinely shouldn't happen in practice
  // (assertDelivered only returns for "successful"/"pending", both of which
  // come with a real Maskawasub id), but a transaction predating this fix
  // could plausibly be missing it.
  const maskawasubId = txn.meta?.maskawasubId;
  if (!maskawasubId) return null;

  const result = await maskawasubRequery(kind, maskawasubId);
  const status = result?.Status;
  if (!status || PENDING_STATUSES.includes(status)) return null; // still pending

  await applyFinalStatus(txn, status);
  return status;
}

// Cable purchases in particular return Status: "pending" immediately and
// only confirm asynchronously (confirmed live 2026-08-01 — see
// services/maskawasub.js's assertDelivered) — this job re-queries any VTU
// transaction still marked pending a few minutes later and reconciles it.
// Runs every 5 minutes.
export function startVtuReconciliation() {
  cron.schedule("*/5 * * * *", async () => {
    const stale = new Date(Date.now() - 3 * 60_000); // give Maskawasub at least 3 min
    const candidates = await Transaction.find({
      reference: { $regex: /^(AIR|DATA|BILL|EXAM)-/ },
      "meta.deliveryStatus": { $in: PENDING_STATUSES },
      createdAt: { $lte: stale },
    }).limit(50);

    let reconciled = 0;
    for (const txn of candidates) {
      try {
        const status = await reconcileOneVtuTransaction(txn);
        if (status) reconciled++;
      } catch (err) {
        console.error(`VTU requery failed for ${txn.reference}:`, err.message);
        await SystemLog.create({ level: "error", source: "reconcileVtu", message: `${txn.reference}: ${err.message}` }).catch(() => {});
      }
    }
    if (candidates.length > 0) {
      await SystemLog.create({
        level: "info",
        source: "reconcileVtu",
        message: `Checked ${candidates.length} pending VTU transaction(s), reconciled ${reconciled}.`,
      }).catch(() => {});
    }
  });
}
