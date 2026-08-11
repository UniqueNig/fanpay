import { Router } from "express";
import { body, param, query, validationResult } from "express-validator";
import { requireAuth } from "../middleware/auth.js";
import { ApiError } from "../middleware/errorHandler.js";
import { Beneficiary } from "../models/Beneficiary.js";

const router = Router();

// The subset of fields that actually identifies "the same beneficiary" per
// type — used both to find a match for dedup on create and to build the
// query. Anything not listed here (label, accountName) is display-only and
// doesn't factor into whether two saves are "the same" recipient.
const IDENTITY_FIELDS = {
  phone: ["network", "phone"],
  electricity: ["provider", "meterNumber"],
  cable: ["provider", "smartCardNumber"],
  transfer: ["accountNumber"],
};

router.get(
  "/",
  requireAuth,
  [query("type").optional().isIn(["phone", "electricity", "cable", "transfer"])],
  async (req, res, next) => {
    try {
      const filter = { uid: req.uid };
      if (req.query.type) filter.type = req.query.type;
      const docs = await Beneficiary.find(filter).sort({ createdAt: -1 }).lean();
      res.json({ beneficiaries: docs.map((b) => ({ ...b, id: b._id })) });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/",
  requireAuth,
  [
    body("type").isIn(["phone", "electricity", "cable", "transfer"]),
    body("label").isString().trim().isLength({ min: 1, max: 40 }),
    body("network").optional().isString().trim(),
    body("phone").optional().isString().trim(),
    body("provider").optional().isString().trim(),
    body("meterNumber").optional().isString().trim(),
    body("meterType").optional().isString().trim(),
    body("smartCardNumber").optional().isString().trim(),
    body("accountNumber").optional().isString().trim(),
    body("accountName").optional().isString().trim(),
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    try {
      const { type, label } = req.body;
      const identityFields = IDENTITY_FIELDS[type];
      const identity = {};
      for (const field of identityFields) {
        const value = req.body[field];
        if (!value) throw new ApiError(400, `${field} is required to save a ${type} beneficiary.`);
        identity[field] = value;
      }

      // Saving a number that's already saved is a no-op, not an error — just
      // return the existing one (refreshing its label if it changed) rather
      // than accumulate silent duplicates every time someone re-checks "save
      // this number" on a purchase they've already saved before.
      const existing = await Beneficiary.findOne({ uid: req.uid, type, ...identity });
      if (existing) {
        if (label && label !== existing.label) {
          existing.label = label;
          await existing.save();
        }
        return res.status(200).json({ beneficiary: { ...existing.toObject(), id: existing._id } });
      }

      const doc = await Beneficiary.create({
        uid: req.uid,
        type,
        label,
        ...identity,
        meterType: req.body.meterType || null,
        accountName: req.body.accountName || null,
      });
      res.status(201).json({ beneficiary: { ...doc.toObject(), id: doc._id } });
    } catch (err) {
      next(err);
    }
  }
);

router.delete(
  "/:id",
  requireAuth,
  [param("id").isMongoId()],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    try {
      const result = await Beneficiary.deleteOne({ _id: req.params.id, uid: req.uid });
      if (result.deletedCount === 0) throw new ApiError(404, "Beneficiary not found.");
      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
