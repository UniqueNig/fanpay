import { Router } from "express";
import crypto from "crypto";
import { body, validationResult } from "express-validator";
import { requireAuth } from "../../middleware/auth.js";
import { ApiError } from "../../middleware/errorHandler.js";
import { DeveloperAccount } from "../../models/DeveloperAccount.js";
import { ApiKey } from "../../models/ApiKey.js";
import { WebhookDelivery } from "../../models/WebhookDelivery.js";

// Management of a developer's own account/keys — gated by requireAuth (the
// consumer app's Firebase session), not requireApiKey. A developer is still
// a logged-in FanFi user underneath; managing keys uses that login, not a
// key you might currently be rotating. See routes/publicApi/airtime.js and
// data.js for the requireApiKey-gated purchase endpoints these keys unlock.
const router = Router();

function checkValidation(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({ error: errors.array()[0].msg });
    return false;
  }
  return true;
}

router.post("/register", requireAuth, async (req, res, next) => {
  try {
    let developer = await DeveloperAccount.findOne({ uid: req.uid });
    if (!developer) {
      developer = await DeveloperAccount.create({ uid: req.uid, email: req.email });
    }
    res.json({ developer });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/website",
  requireAuth,
  [body("websiteUrl").isURL({ require_protocol: true }).withMessage("Enter a full website URL, e.g. https://example.com")],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const developer = await DeveloperAccount.findOne({ uid: req.uid });
      if (!developer) throw new ApiError(404, "Register as a developer first.");

      developer.websiteUrl = req.body.websiteUrl.trim();
      await developer.save();
      res.json({ success: true, developer });
    } catch (err) {
      next(err);
    }
  }
);

router.get("/account", requireAuth, async (req, res, next) => {
  try {
    const developer = await DeveloperAccount.findOne({ uid: req.uid });
    if (!developer) throw new ApiError(404, "Not registered as a developer yet.");

    const keys = await ApiKey.find({ developerAccountId: developer._id }).sort({ createdAt: -1 }).lean();
    res.json({
      developer,
      keys: keys.map((k) => ({
        id: k._id, name: k.name, environment: k.environment, keyPrefix: k.keyPrefix,
        status: k.status, lastUsedAt: k.lastUsedAt, rateLimitPerMinute: k.rateLimitPerMinute, createdAt: k.createdAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// Sets/updates the URL that "purchase.updated" events (jobs/reconcileVtu.js,
// once a developer-API purchase resolves) get POSTed to. Generates a secret
// on first setup only — changing the URL alone doesn't rotate it, since a
// developer's already-deployed verification code depends on it staying the
// same; use POST /webhook/regenerate-secret for that explicitly.
router.post(
  "/webhook",
  requireAuth,
  [body("webhookUrl").isURL({ require_protocol: true }).withMessage("Enter a full URL, e.g. https://example.com/webhooks/fanfi")],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const developer = await DeveloperAccount.findOne({ uid: req.uid });
      if (!developer) throw new ApiError(404, "Register as a developer first.");

      developer.webhookUrl = req.body.webhookUrl.trim();
      if (!developer.webhookSecret) {
        developer.webhookSecret = crypto.randomBytes(32).toString("base64url");
      }
      await developer.save();
      res.json({ success: true, webhookUrl: developer.webhookUrl, webhookSecret: developer.webhookSecret });
    } catch (err) {
      next(err);
    }
  }
);

router.post("/webhook/regenerate-secret", requireAuth, async (req, res, next) => {
  try {
    const developer = await DeveloperAccount.findOne({ uid: req.uid });
    if (!developer) throw new ApiError(404, "Register as a developer first.");
    if (!developer.webhookUrl) throw new ApiError(400, "Set a webhook URL before generating a secret.");

    developer.webhookSecret = crypto.randomBytes(32).toString("base64url");
    await developer.save();
    res.json({ success: true, webhookSecret: developer.webhookSecret });
  } catch (err) {
    next(err);
  }
});

router.post("/webhook/disable", requireAuth, async (req, res, next) => {
  try {
    const developer = await DeveloperAccount.findOne({ uid: req.uid });
    if (!developer) throw new ApiError(404, "Register as a developer first.");

    developer.webhookUrl = null;
    developer.webhookSecret = null;
    await developer.save();
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

// Paginated delivery history — a developer's own way to see what was sent
// and whether it succeeded, independent of whether they built their own
// logging on the receiving end.
router.get("/webhook-deliveries", requireAuth, async (req, res, next) => {
  try {
    const developer = await DeveloperAccount.findOne({ uid: req.uid }).select("_id").lean();
    if (!developer) throw new ApiError(404, "Register as a developer first.");

    const { cursor = "", limit = "20" } = req.query;
    const pageSize = Math.min(Number(limit) || 20, 100);
    const skip = Number(cursor) || 0;

    const filter = { developerAccountId: developer._id };
    const total = await WebhookDelivery.countDocuments(filter);
    const docs = await WebhookDelivery.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(pageSize)
      .select("-payload")
      .lean();
    const nextCursor = skip + pageSize < total ? String(skip + pageSize) : null;

    res.json({ deliveries: docs.map((d) => ({ ...d, id: d._id })), nextCursor });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/keys",
  requireAuth,
  [
    body("environment").isIn(["sandbox", "live"]),
    body("name").optional().isString().trim(),
  ],
  async (req, res, next) => {
    if (!checkValidation(req, res)) return;
    try {
      const developer = await DeveloperAccount.findOne({ uid: req.uid });
      if (!developer) throw new ApiError(404, "Register as a developer first.");

      const { environment, name } = req.body;

      // A live key is a request for real, unsupervised spend access — an
      // admin reviewing it needs to see what's actually being built before
      // approving (DeveloperAccount.status), so this is required up front,
      // not just encouraged. Sandbox keys have no such requirement.
      if (environment === "live" && !developer.websiteUrl) {
        throw new ApiError(400, "Add your website URL before requesting live API access.");
      }

      // 32 random bytes, base64url — 256 bits of entropy, infeasible to
      // brute-force regardless of hash speed (see models/ApiKey.js for why
      // this is hashed with plain SHA-256, not bcrypt). Shown once, right
      // here — never stored or displayed again after this response.
      const secret = crypto.randomBytes(32).toString("base64url");
      const plaintextKey = `fk_${environment === "live" ? "live" : "sandbox"}_${secret}`;
      const keyHash = crypto.createHash("sha256").update(plaintextKey).digest("hex");
      const keyPrefix = plaintextKey.slice(0, 18) + "...";

      const apiKey = await ApiKey.create({
        developerAccountId: developer._id, name: name || "", environment, keyPrefix, keyHash,
      });

      res.status(201).json({
        success: true,
        key: plaintextKey, // one-time reveal — the caller must save this now
        id: apiKey._id,
        environment: apiKey.environment,
        keyPrefix: apiKey.keyPrefix,
      });
    } catch (err) {
      next(err);
    }
  }
);

// Sandbox money is fake and has no real funding flow (see
// models/DeveloperAccount.js) — resetting it back to the starting ₦500,000
// is the only way to "top up" once a developer has spent it down testing,
// self-serve, no admin involved (unlike live balance, which is just the
// developer's real FanFi wallet).
router.post("/sandbox/reset", requireAuth, async (req, res, next) => {
  try {
    const developer = await DeveloperAccount.findOne({ uid: req.uid });
    if (!developer) throw new ApiError(404, "Register as a developer first.");

    developer.sandboxBalance = 500_000;
    await developer.save();
    res.json({ success: true, sandboxBalance: developer.sandboxBalance });
  } catch (err) {
    next(err);
  }
});

router.post("/keys/:id/revoke", requireAuth, async (req, res, next) => {
  try {
    const developer = await DeveloperAccount.findOne({ uid: req.uid });
    if (!developer) throw new ApiError(404, "Not registered as a developer yet.");

    const apiKey = await ApiKey.findOne({ _id: req.params.id, developerAccountId: developer._id });
    if (!apiKey) throw new ApiError(404, "API key not found.");

    apiKey.status = "revoked";
    await apiKey.save();
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

export default router;
