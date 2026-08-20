import { Router } from "express";
import { body, validationResult } from "express-validator";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { cloudinary, assertCloudinaryConfigured } from "../config/cloudinary.js";
import { KycSubmission } from "../models/KycSubmission.js";
import { User } from "../models/User.js";
import { ApiError } from "../middleware/errorHandler.js";
import { sendKycReviewedEmail } from "../services/email.js";
import { safeCheckAndUnlock } from "../services/growthEngine.js";

const router = Router();

function signedUrl(publicId) {
  // Signed URL for a private ("authenticated" delivery type) asset — the
  // signature can't be forged without the account's API secret, so this
  // isn't guessable/publicly reachable the way an unsigned URL would be.
  // (True time-boxed expiry needs Cloudinary's token-based-auth add-on,
  // which isn't enabled here — this matches what a base Cloudinary plan
  // supports.)
  return cloudinary.url(publicId, {
    type: "authenticated",
    sign_url: true,
    secure: true,
    resource_type: "image",
  });
}

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    assertCloudinaryConfigured();
    const { status = "pending", cursor = "", limit = "20" } = req.query;
    const pageSize = Math.min(Number(limit) || 20, 100);
    const skip = Number(cursor) || 0;
    const filter = status === "all" ? {} : { status };

    const total = await KycSubmission.countDocuments(filter);
    const docs = await KycSubmission.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(pageSize).lean();
    const uids = docs.map((d) => d.uid);
    const users = await User.find({ uid: { $in: uids } }).select("uid fullName email phone").lean();
    const userByUid = Object.fromEntries(users.map((u) => [u.uid, u]));

    const submissions = await Promise.all(
      docs.map(async (d) => {
        const [idImageUrl, selfieUrl] = await Promise.all([signedUrl(d.idImagePath), signedUrl(d.selfiePath)]);
        const u = userByUid[d.uid] || {};
        return {
          uid: d.uid,
          fullName: u.fullName || "",
          email: u.email || "",
          phone: u.phone || "",
          kyc: {
            status: d.status,
            idType: d.idType,
            idNumber: d.idNumber,
            idImageUrl,
            selfieUrl,
            submittedAt: d.createdAt,
            reviewedAt: d.reviewedAt,
            reviewedBy: d.reviewedBy,
            note: d.note,
          },
        };
      })
    );

    const nextCursor = skip + pageSize < total ? String(skip + pageSize) : null;
    res.json({ submissions, nextCursor });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/:uid/review",
  requireAdmin,
  [body("status").isIn(["verified", "rejected"]), body("note").optional().isString().trim()],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    try {
      const submission = await KycSubmission.findOne({ uid: req.params.uid });
      if (!submission) throw new ApiError(404, "This user has no KYC submission.");

      // A real person only has one NIN — if it's already verified on a
      // different account, this is either a multi-accounting attempt or a
      // genuine mixup, and either way approving a second account with the
      // same ID number defeats the point of identity verification. Doesn't
      // touch pending/rejected duplicates (e.g. a resubmission after a typo),
      // only blocks the approval transition itself.
      if (req.body.status === "verified") {
        const duplicate = await KycSubmission.findOne({
          idNumber: submission.idNumber, status: "verified", uid: { $ne: submission.uid },
        });
        if (duplicate) throw new ApiError(400, `This ID number is already verified on another account (${duplicate.uid}).`);
      }

      submission.status = req.body.status;
      submission.reviewedAt = new Date();
      submission.reviewedBy = req.uid;
      submission.note = req.body.note || null;
      await submission.save();

      if (submission.status === "verified") await safeCheckAndUnlock(submission.uid);

      const user = await User.findOne({ uid: submission.uid }).select("email fullName").lean();
      if (user) sendKycReviewedEmail(user.email, user.fullName, submission.status, submission.note);

      res.json({ success: true, status: submission.status });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
