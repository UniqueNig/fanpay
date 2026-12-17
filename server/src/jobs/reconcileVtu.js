import cron from "node-cron";
import { Transaction } from "../models/Transaction.js";
import { User } from "../models/User.js";
import { creditWallet } from "../services/wallet.js";
import { maskawasubRequery } from "../services/maskawasub.js";
import { setsubFindTransaction } from "../services/setsub.js";
import { SystemLog } from "../models/SystemLog.js";
import { queueWebhookDeliveryForTransaction } from "../services/webhooks.js";

const PENDING_STATUSES = ["pending", "initiated", "processing"];
// VTpass used "delivered"; Maskawasub (DATA- only now) uses "successful".
// Setsub's real value, confirmed against a genuine live purchase (2026-08-19,
// a real ₦100 MTN airtime top-up that actually landed) is "success" —
// singular, no "-ful" — which is NOT what its own sandbox ever showed:
// sandbox transactions sat at "failed" permanently across 2+ minutes of
// polling on 2026-08-11, which is why this list originally (wrongly)
// guessed "successful". Trust this one — sandbox couldn't be trusted here,
// live data now can.
const SUCCESS_STATUSES = ["successful", "success", "delivered"];

// How long a transaction can sit unresolved (no terminal status from the
// provider, or no record found at all) before this job gives up waiting and
// refunds it as failed. Deliberately generous — routes/vtu.js's
// debitThenPurchase now defers to this job rather than refunding
// immediately the moment a Setsub purchase call is ambiguous (timeout,
// dropped connection), specifically to avoid refunding something Setsub is
// still quietly processing (see that file's long comment, 2026-08-29). A
// short give-up window here would just recreate the same race one layer
// later. 2 hours is well beyond every confirmed real-world Setsub
// settlement time seen so far (seconds to a few minutes) while still
// guaranteeing a stuck transaction doesn't hold a customer's money forever;
// an admin can always force this sooner via the manual Requery button.
const GIVE_UP_AFTER_MS = 2 * 60 * 60 * 1000;

function isStale(txn) {
  return Date.now() - new Date(txn.createdAt).getTime() > GIVE_UP_AFTER_MS;
}

// Refunds the wallet and records the final status — shared by both provider
// branches below so a genuine delivery failure (as opposed to "still
// pending") is handled identically regardless of which API reported it.
// creditWallet is idempotent on reference, so calling this twice for the
// same transaction (e.g. cron + manual requery both catching it) is safe.
export async function applyFinalStatus(txn, status, extra = {}) {
  if (!SUCCESS_STATUSES.includes(status)) {
    const user = await User.findById(txn.userId);
    if (user) {
      await creditWallet(user.uid, txn.amount, txn.reference + "_refund", `Refund: ${txn.title}`, "↩️", {
        reason: "vtu_delivery_failed",
        originalReference: txn.reference,
      });
    }
  }
  // `extra` carries a best-effort electricityToken/pin/serialNumber pulled
  // from the SAME lookup that resolved `status` (2026-08-20 — previously
  // this only ever wrote deliveryStatus, so a token/pin that only became
  // available once a purchase resolved asynchronously was silently
  // discarded forever). Only merged in when actually present, so a null
  // re-fetch never clobbers a value the initial purchase call already set.
  const cleanExtra = Object.fromEntries(Object.entries(extra).filter(([, v]) => v != null));
  txn.meta = { ...txn.meta, deliveryStatus: status, ...cleanExtra };
  await txn.save();

  // Only meaningful for a developer-API purchase — a consumer-app purchase
  // has no webhook URL to notify, and queueWebhookDeliveryForTransaction is
  // itself a no-op for those (checks meta.source). Never let a webhook
  // queueing failure block the actual status update above, which already
  // happened by this point.
  await queueWebhookDeliveryForTransaction(txn).catch((err) => {
    console.error(`Failed to queue webhook for ${txn.reference}:`, err.message);
  });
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
// RESOLVED 2026-08-19: sandbox transactions sat at `status: "failed"`
// permanently (2+ minutes of polling, never transitioning) while `desc` said
// "successful" — a real contradiction that made the sandbox useless for
// confirming this path. A genuine live ₦100 MTN airtime purchase settled
// within seconds to `status: "success"` (see SUCCESS_STATUSES above) with a
// `desc` that matched, and the airtime actually landed. Trust `status`.
export async function reconcileOneVtuTransaction(txn) {
  if (
    txn.reference.startsWith("AIR-") || txn.reference.startsWith("BILL-") ||
    txn.reference.startsWith("EXAM-") || txn.reference.startsWith("BBAND-")
  ) {
    // Setsub has no by-id/by-reference GET, only a full transaction list,
    // matched by request_id — which is just this transaction's own
    // reference (see routes/vtu.js, which sends it as `request_id` on
    // every purchase call). See services/setsub.js's setsubFindTransaction.
    const result = await setsubFindTransaction(txn.reference);
    const status = result?.status;
    if (!status || PENDING_STATUSES.includes(status)) {
      if (isStale(txn)) {
        await applyFinalStatus(txn, "failed");
        return "failed";
      }
      return null; // still pending, or not found yet — keep waiting
    }
    // CONFIRMED with Setsub support (2026-08-20): the token/units aren't at
    // the top level of a /user/transactions row at all — they're nested
    // under provider_summary.service, attached a few seconds after the
    // purchase call itself (which always comes back empty for async
    // services). Electricity's shape is confirmed directly:
    //   provider_summary: { service: { meter_no, token, units } }
    // Exam (WAEC/JAMB) presumably follows the same provider_summary.service
    // nesting — NOT independently confirmed with Setsub, kept as a
    // reasonable inference alongside the old top-level/PascalCase checks as
    // fallbacks. Harmless if any of these are wrong: applyFinalStatus's
    // filter drops undefined values, never worse than not trying.
    const service = result?.provider_summary?.service;
    await applyFinalStatus(txn, status, {
      electricityToken: service?.token || result?.Token || result?.token,
      electricityUnits: service?.units,
      pin: service?.pin || result?.Pin || result?.pin,
      serialNumber: service?.serial || result?.Serial || result?.serial,
    });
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
  if (!status || PENDING_STATUSES.includes(status)) {
    if (isStale(txn)) {
      await applyFinalStatus(txn, "failed");
      return "failed";
    }
    return null; // still pending
  }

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
      reference: { $regex: /^(AIR|DATA|BILL|EXAM|BBAND)-/ },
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
