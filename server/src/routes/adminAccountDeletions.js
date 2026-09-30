import { Router } from "express";
import { body, validationResult } from "express-validator";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { ApiError } from "../middleware/errorHandler.js";
import { firebaseAuth, firestoreDb } from "../config/firebaseAdmin.js";
import { cloudinary } from "../config/cloudinary.js";
import { AccountDeletionRequest } from "../models/AccountDeletionRequest.js";
import { User } from "../models/User.js";
import { KycSubmission } from "../models/KycSubmission.js";
import { Beneficiary } from "../models/Beneficiary.js";
import { LoginLog } from "../models/LoginLog.js";
import { PinResetRequest } from "../models/PinResetRequest.js";
import { unregisterPushToken } from "../services/push.js";

// Everything personal tied to an account, removed on an approved deletion
// request (this is what the public /delete-account page and the privacy
// policy promise). Transactions and disputes are deliberately KEPT: they're
// financial records needed for accounting, reconciliation and fraud checks,
// and hold no identity data beyond the internal user id.
async function deleteUserData(uid) {
  const user = await User.findOne({ uid }).select("pushTokens").lean();
  await Promise.all((user?.pushTokens || []).map((t) => unregisterPushToken(uid, t).catch(() => {})));

  // KYC images live in Cloudinary under kyc/<uid>/ (routes/kyc.js).
  if (cloudinary.config().api_key) {
    await cloudinary.api
      .delete_resources_by_prefix(`kyc/${uid}/`, { type: "authenticated", resource_type: "image" })
      .catch((err) => console.error(`KYC image delete failed for ${uid}:`, err.message));
    await cloudinary.api.delete_folder(`kyc/${uid}`).catch(() => {});
  }

  // Live-chat thread (chats/<uid> plus its messages subcollection).
  await firestoreDb.recursiveDelete(firestoreDb.collection("chats").doc(uid))
    .catch((err) => console.error(`Chat delete failed for ${uid}:`, err.message));

  await Promise.all([
    KycSubmission.deleteMany({ uid }),
    Beneficiary.deleteMany({ uid }),
    LoginLog.deleteMany({ uid }),
    PinResetRequest.deleteMany({ uid }),
  ]);
}

const router = Router();

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const { status = "pending", cursor = "", limit = "20" } = req.query;
    const pageSize = Math.min(Number(limit) || 20, 100);
    const skip = Number(cursor) || 0;
    const filter = status === "all" ? {} : { status };

    const total = await AccountDeletionRequest.countDocuments(filter);
    const docs = await AccountDeletionRequest.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(pageSize).lean();
    const nextCursor = skip + pageSize < total ? String(skip + pageSize) : null;

    res.json({
      requests: docs.map((d) => ({ ...d, id: d._id, requestedAt: d.createdAt })),
      nextCursor,
    });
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
      const request = await AccountDeletionRequest.findById(req.params.id);
      if (!request) throw new ApiError(404, "Request not found.");

      const { action } = req.body;

      if (action === "approve") {
        // Permanently removes the Auth account and Mongo profile — no undo.
        // The frontend confirms this with the admin before calling here.
        await deleteUserData(request.uid);
        await firebaseAuth.deleteUser(request.uid).catch((err) => {
          if (err.code !== "auth/user-not-found") throw err;
        });
        await User.deleteOne({ uid: request.uid });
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
