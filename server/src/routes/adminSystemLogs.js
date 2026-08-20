import { Router } from "express";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { SystemLog } from "../models/SystemLog.js";

const router = Router();

// Mirrors AdminSystemLogs.jsx's bucketOf() grouping — kept in sync manually
// since it's a small, deliberately hardcoded taxonomy of known `source`
// values (see services/purchaseAlerts.js, jobs/*.js, routes/webhooks.js),
// not a field stored on the document itself. Moved server-side so the
// bucket tabs can filter+paginate together instead of only ever seeing
// whatever happened to be on the currently loaded page.
const BUCKET_MATCH = {
  Purchases: { source: { $regex: /^vtuPurchase/ } },
  Webhooks: { source: { $regex: /webhook/i } },
  Jobs: { source: { $in: ["balanceReconciliation", "reconcileVtu", "bonusMaturation", "growthEngine"] } },
  Email: { source: "email" },
};

router.get("/", requireAdmin, async (req, res, next) => {
  try {
    const { bucket = "All", cursor = "", limit = "30" } = req.query;
    const pageSize = Math.min(Number(limit) || 30, 100);
    const skip = Number(cursor) || 0;

    let filter = {};
    if (bucket === "Other") {
      filter = { $nor: Object.values(BUCKET_MATCH) };
    } else if (BUCKET_MATCH[bucket]) {
      filter = BUCKET_MATCH[bucket];
    }

    const total = await SystemLog.countDocuments(filter);
    const docs = await SystemLog.find(filter).sort({ timestamp: -1, _id: -1 }).skip(skip).limit(pageSize).lean();
    const nextCursor = skip + pageSize < total ? String(skip + pageSize) : null;

    res.json({ logs: docs.map((l) => ({ ...l, id: l._id })), nextCursor });
  } catch (err) {
    next(err);
  }
});

export default router;
