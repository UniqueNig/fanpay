import { Router } from "express";
import { body, validationResult } from "express-validator";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { ApiError } from "../middleware/errorHandler.js";
import { PinResetRequest } from "../models/PinResetRequest.js";
import { User } from "../models/User.js";
import { sendPinResetApprovedEmail } from "../services/email.js";

const router = Router();

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const { status = "pending", cursor = "", limit = "20" } = req.query;
    const pageSize = Math.min(Number(limit) || 20, 100);
    const skip = Number(cursor) || 0;
    const filter = status === "all" ? {} : { status };

    const total = await PinResetRequest.countDocuments(filter);
    const docs = await PinResetRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(pageSize).lean();
    const nextCursor = skip + pageSize < total ? String(skip + pageSize) : null;

    res.json({ requests: docs.map((d) => ({ ...d, id: d._id, requestedAt: d.createdAt })), nextCursor });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/:id/resolve",
  requireAdmin,
  [body("action").isIn(["approve", "reject"])],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    try {
      const request = await PinResetRequest.findById(req.params.id);
      if (!request) throw new ApiError(404, "Request not found.");

      const { action } = req.body;
      if (action === "approve") {
        // Clears the PIN hash (prompts a new one on next set) and lifts any
        // lockout from too many failed attempts — this is the only way a
        // locked account gets unstuck.
        const user = await User.findOneAndUpdate(
          { uid: request.uid },
          { transactionPinHash: null, pinAttempts: 0, pinLocked: false },
          { new: true }
        ).select("email fullName");
        if (user) sendPinResetApprovedEmail(user.email, user.fullName);
      }

      request.status = action === "approve" ? "approved" : "rejected";
      request.resolvedAt = new Date();
      request.resolvedBy = req.uid;
      await request.save();

      res.json({ success: true });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
