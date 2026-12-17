import { Router } from "express";
import { body, validationResult } from "express-validator";
import { User } from "../models/User.js";
import { Transaction } from "../models/Transaction.js";
import { requireAuth } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { sendWelcomeEmail } from "../services/email.js";
import { generateReferralCode, grantWelcomeBonusIfEnabled, linkReferral } from "../services/growthEngine.js";
import { registerPushToken, unregisterPushToken } from "../services/push.js";

const router = Router();

// Escapes regex special characters in free-text search input before it's
// used to build a RegExp (matches the same guard in routes/admin.js).
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// 10 digits total, matching NUBAN length — "0" + a 9-digit random number.
function generateAccountNumber() {
  return "0" + Math.floor(Math.random() * 900000000 + 100000000);
}

// transaction.meta carries whatever a purchase/deposit route found useful to
// record internally — that includes real wholesale cost data (buyingPrice/
// sellingPrice reveal FanFi's exact margin per purchase) and raw
// provider-internal identifiers/debug text, none of which should ever reach
// a customer's own browser. TransactionDetailModal.jsx already hides these
// from the receipt UI, but that's cosmetic only — the previous version of
// this route still sent the raw meta object over the wire regardless, so
// anyone opening devtools' Network tab could read it directly. This is the
// actual enforcement point; keep it as the superset of what the frontend hides.
const HIDDEN_META_KEYS = new Set([
  "buyingPrice", "sellingPrice", "maskawasubId", "vtpassTxId", "apiResponse",
  "adminAction", "adminUid", "resolvedBy", "resolvedAt",
]);

function sanitizeMeta(meta = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(meta)) {
    if (!HIDDEN_META_KEYS.has(key)) clean[key] = value;
  }
  return clean;
}

// Returns the user profile plus their 200 most recent transactions, mirroring
// the shape the frontend previously read straight off the Firestore user doc
// (userData.balance, userData.transactions) so AuthContext needs minimal changes.
router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const user = await User.findOne({ uid: req.uid });
    if (!user) throw new ApiError(404, "User record not found.");

    const transactions = await Transaction.find({ userId: user._id })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();

    // Never send the hash itself — just whether one exists.
    // pushTokens: device identifiers, no use to the browser.
    const { transactionPinHash, pushTokens, ...userWithoutPinHash } = user.toObject();

    res.json({
      user: {
        ...userWithoutPinHash,
        hasPin: !!transactionPinHash,
        transactions: transactions.map((tx) => ({
          id: tx.reference,
          type: tx.type,
          title: tx.title,
          amount: tx.amount,
          date: tx.createdAt,
          category: tx.category,
          reference: tx.reference,
          ...sanitizeMeta(tx.meta),
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

// Paginated version of the transactions embedded in GET /me (which stays
// capped at 200 for that combined profile+preview payload) — this is what
// the dedicated Transactions page uses, so a long-tenured user can actually
// reach transactions older than their 200 most recent.
router.get("/me/transactions", requireAuth, async (req, res, next) => {
  try {
    const { cursor = "", limit = "20", type = "", search = "" } = req.query;
    const pageSize = Math.min(Number(limit) || 20, 100);
    const skip = Number(cursor) || 0;

    const user = await User.findOne({ uid: req.uid }).select("_id").lean();
    if (!user) throw new ApiError(404, "User record not found.");

    const filter = { userId: user._id };
    if (type === "credit" || type === "debit") filter.type = type;
    if (search.trim()) {
      const regex = new RegExp(escapeRegex(search.trim()), "i");
      filter.$or = [{ title: regex }, { reference: regex }];
    }

    const total = await Transaction.countDocuments(filter);
    const docs = await Transaction.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(pageSize).lean();
    const nextCursor = skip + pageSize < total ? String(skip + pageSize) : null;

    res.json({
      transactions: docs.map((tx) => ({
        id: tx.reference,
        type: tx.type,
        title: tx.title,
        amount: tx.amount,
        date: tx.createdAt,
        category: tx.category,
        reference: tx.reference,
        ...sanitizeMeta(tx.meta),
      })),
      nextCursor,
    });
  } catch (err) {
    next(err);
  }
});

// Called once right after Firebase signup/Google sign-in to create the Mongo profile.
// Idempotent on uid — safe to call again on every login.
router.post(
  "/",
  requireAuth,
  [
    body("fullName").optional().isString().trim().isLength({ max: 120 }),
    body("phone").optional().isString().trim().isLength({ max: 20 }),
    body("referralCode").optional().isString().trim().isLength({ max: 20 }),
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    try {
      const existing = await User.findOne({ uid: req.uid });
      if (existing) return res.json({ user: existing });

      const phone = (req.body.phone || "").trim();
      // App-level check, not a schema unique index — many existing accounts
      // share phone: "" (Google sign-in doesn't collect one), and a unique
      // index would treat those empty strings as colliding with each other.
      // Scoped to signup only; PATCH /me below doesn't re-check this.
      if (phone && (await User.exists({ phone }))) {
        throw new ApiError(400, "This phone number is already registered to another account.");
      }

      const user = await User.create({
        uid: req.uid,
        email: req.email,
        fullName: req.body.fullName || "",
        phone,
        accountNumber: generateAccountNumber(),
        referralCode: await generateReferralCode(),
        // trust proxy is set (index.js) so req.ip is the real client IP, not
        // the platform's proxy — used only for the admin referral list's
        // shared-device flag (adminMarketing.js), never to block signup.
        signupIp: req.ip || null,
        signupUserAgent: req.headers["user-agent"] || null,
      });
      // Awaited (unlike sendWelcomeEmail below) — these are cheap local
      // writes, and awaiting them means the frontend's first GET /rewards
      // call can never race ahead of the WelcomeBonus/Referral docs existing.
      await grantWelcomeBonusIfEnabled(user.uid);
      if (req.body.referralCode) await linkReferral(user.uid, req.body.referralCode);
      sendWelcomeEmail(user.email, user.fullName);
      res.status(201).json({ user });
    } catch (err) {
      next(err);
    }
  }
);

// Lets a user set/update their phone number after signup — needed since
// Google sign-in doesn't collect one, and it's required before Aspfiy
// virtual accounts can be reserved (routes/deposits.js).
router.patch(
  "/me",
  requireAuth,
  [body("phone").isString().trim().isLength({ min: 10, max: 15 }).withMessage("Enter a valid phone number.")],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    try {
      const phone = req.body.phone.trim();
      // Same guard as signup (routes/users.js POST /) — closes the gap where
      // someone could sign up with a unique/blank phone then update it to
      // match an already-registered number afterward.
      const takenByAnother = await User.exists({ phone, uid: { $ne: req.uid } });
      if (takenByAnother) throw new ApiError(400, "This phone number is already registered to another account.");

      const user = await User.findOneAndUpdate({ uid: req.uid }, { phone }, { new: true });
      if (!user) throw new ApiError(404, "User record not found.");
      res.json({ success: true, phone: user.phone });
    } catch (err) {
      next(err);
    }
  }
);

// Mobile app registers its FCM device token after login, and removes it on
// logout so a signed-out phone stops receiving that account's alerts.
const pushTokenRule = body("token").isString().trim().isLength({ min: 20, max: 4096 }).withMessage("Invalid push token.");

router.post("/me/push-token", requireAuth, [pushTokenRule], async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
  try {
    await registerPushToken(req.uid, req.body.token.trim());
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post("/me/push-token/remove", requireAuth, [pushTokenRule], async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
  try {
    await unregisterPushToken(req.uid, req.body.token.trim());
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
