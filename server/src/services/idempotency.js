import { IdempotencyKey } from "../models/IdempotencyKey.js";
import { Transaction } from "../models/Transaction.js";
import { ApiError } from "../middleware/errorHandler.js";

// Returns the ORIGINAL purchase's Transaction doc if this key has been used
// before by this developer, or null if it's a fresh key (caller should
// proceed with a normal purchase). Each route builds its own response from
// this the same way it builds one from a fresh purchase — kept here rather
// than returning a pre-shaped response, since airtime/data/bill/exam each
// expose slightly different fields (electricityToken, pin, etc.).
export async function findIdempotentReplayTxn(developerAccountId, key) {
  if (!key) return null;
  const existing = await IdempotencyKey.findOne({ developerAccountId, key }).lean();
  if (!existing) return null;

  const txn = await Transaction.findOne({ reference: existing.reference }).lean();
  if (!txn) throw new ApiError(500, "This idempotency key matches a purchase that no longer exists.");
  return txn;
}

// Records a key against a purchase that has genuinely happened — call only
// AFTER debitThenPurchaseApi succeeds, never for a request that errored
// before charging anything (a fresh retry after a validation/balance error
// is safe and correct, nothing to protect it against).
export async function recordIdempotencyKey(developerAccountId, key, reference) {
  if (!key) return;
  await IdempotencyKey.create({ developerAccountId, key, reference }).catch((err) => {
    // Unique-index collision — two concurrent requests raced on the same
    // key. Whichever loses just doesn't record; the winner's row is what
    // future replays will find, which is the correct outcome either way.
    if (err.code !== 11000) throw err;
  });
}
