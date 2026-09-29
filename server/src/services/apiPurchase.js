import { User } from "../models/User.js";
import { Transaction } from "../models/Transaction.js";
import { DeveloperAccount } from "../models/DeveloperAccount.js";
import { ApiError } from "../middleware/errorHandler.js";
import { debitWallet, creditWallet } from "./wallet.js";

// Parallel to routes/vtu.js's requireBalanceAndPin/debitThenPurchase, but
// for the developer-API pathway: API-key possession replaces the PIN (a
// third-party server-to-server caller can't be prompted for the account's
// transaction PIN). Live-mode purchases debit the developer's own
// User.balance — the same wallet the consumer app uses — via the existing
// debitWallet/creditWallet (services/wallet.js), not a separate balance.
// This was a deliberate simplification over an earlier separate-balance
// design: reusing the already-battle-tested wallet functions (atomic
// session transaction, idempotent-by-reference) beats maintaining a
// parallel debit/credit pair, at the cost of a leaked live key being able
// to spend the developer's whole wallet rather than a pre-funded cap —
// an accepted tradeoff, made explicitly, not an oversight.
//
// Sandbox-mode purchases never touch User.balance or a real provider — see
// debitThenPurchaseApi's sandbox branch, which only ever calls into
// services/sandboxProvider.js and DeveloperAccount.sandboxBalance, a
// separate pool of pure test money (2026-08-19 — previously sandbox had no
// balance concept at all, so "insufficient balance" could never be tested).

function isDuplicateKeyError(err) {
  return err && err.code === 11000;
}

async function findLinkedUser(developer) {
  const user = await User.findOne({ uid: developer.uid });
  if (!user) throw new ApiError(404, "Linked account not found.");
  return user;
}

// Sandbox: log the attempt as a Transaction (for the developer's own usage
// visibility) but never move any REAL balance — there's nothing real to
// protect. Idempotent by reference, same as the live path.
async function recordSandboxTransaction(developer, amount, reference, title, category, meta) {
  const user = await findLinkedUser(developer);
  try {
    await Transaction.create({ userId: user._id, type: "debit", title, amount, category, reference, meta });
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
  }
}

// `simulate` is a sandbox-only testing affordance (services/sandboxProvider.js) —
// a live key sending it almost certainly means a developer forgot to strip
// it before deploying, which deserves a loud, clear rejection here rather
// than the field being silently ignored and a real purchase going through
// when they thought they were still testing.
export function rejectSimulateOnLive(apiKey, simulate) {
  if (simulate && apiKey.environment !== "sandbox") {
    throw new ApiError(400, '"simulate" is only usable with a sandbox API key.');
  }
}

// Fast-fail check before attempting a purchase. Sandbox now has its own
// real (if fake) balance floor — a developer can genuinely run it to zero
// and see the same "insufficient balance" error live mode would give,
// instead of sandbox silently allowing infinite spend.
export async function requireApiKeyAndBalance(apiKey, developer, amount) {
  if (developer.status === "suspended") throw new ApiError(403, "This developer account is suspended.");

  if (apiKey.environment === "sandbox") {
    if (developer.sandboxBalance < amount) {
      throw new ApiError(400, "Insufficient sandbox balance. Reset it from the Developer Portal.");
    }
    return;
  }

  const user = await findLinkedUser(developer);
  if (user.suspended) throw new ApiError(403, "This account has been suspended.");
  if (user.balance < amount) throw new ApiError(400, "Insufficient wallet balance.");
}

// `purchase` is the function that actually "delivers" — either a real
// provider call (services/setsub.js/maskawasub.js) for live mode, or a
// services/sandboxProvider.js simulator for sandbox, honoring the request's
// optional `simulate` field. Live mode debits first, then refunds
// automatically on failure (same ordering as routes/vtu.js's
// debitThenPurchase, and for the same reason — closes the double-spend race
// a post-purchase debit would leave open). Sandbox runs `purchase` FIRST
// instead: it's fully synchronous and fake, so there's no race to close,
// and it lets a simulated failure skip touching sandboxBalance entirely
// rather than debiting then immediately crediting back the same fake money.
export async function debitThenPurchaseApi({ apiKey, developer, amount, reference, title, category, meta, purchase }) {
  if (apiKey.environment === "sandbox") {
    const result = await purchase(); // throws on simulate: "failed" — never reaches the lines below
    await DeveloperAccount.updateOne({ _id: developer._id }, { $inc: { sandboxBalance: -amount } });
    await recordSandboxTransaction(developer, amount, reference, title, category, { ...meta, sandbox: true });
    return result;
  }

  // No push alerts for API traffic — a developer reselling at volume would
  // get one per sale.
  await debitWallet(developer.uid, amount, reference, title, category, { ...meta, sandbox: false }, { notify: false });
  try {
    return await purchase();
  } catch (err) {
    await creditWallet(developer.uid, amount, reference + "_refund", `Refund: ${title}`, "↩️", {
      reason: "api_purchase_failed",
    }, { notify: false });
    throw err;
  }
}
