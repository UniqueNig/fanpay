import { Router } from "express";
import { requireApiKey, perKeyLimiter, logApiRequest } from "../../middleware/requireApiKey.js";
import { ApiError } from "../../middleware/errorHandler.js";
import { Transaction } from "../../models/Transaction.js";
import { User } from "../../models/User.js";

// Lets a developer poll for the final outcome of a purchase that came back
// "processing" (real airtime/electricity/cable/WAEC/JAMB purchases are
// always async — see services/setsub.js) — the only way to find out right
// now, since outbound webhooks don't exist yet (DeveloperDocs.jsx's
// "Coming Later"). Scoped to `meta.source: "developer_api"` AND the calling
// developer's own linked User — a reference from a different account, or
// one of that same person's own personal consumer-app purchases, is
// indistinguishable from "not found", never leaked either way.
const router = Router();

router.get("/transactions/:reference", requireApiKey, perKeyLimiter, logApiRequest, async (req, res, next) => {
  try {
    const user = await User.findOne({ uid: req.developer.uid }).select("_id").lean();
    if (!user) throw new ApiError(404, "Transaction not found.");

    const txn = await Transaction.findOne({
      reference: req.params.reference,
      userId: user._id,
      "meta.source": "developer_api",
    }).lean();
    if (!txn) throw new ApiError(404, "Transaction not found.");

    res.json({
      reference: txn.reference,
      status: txn.meta?.deliveryStatus || null,
      amount: txn.amount,
      createdAt: txn.createdAt,
      pin: txn.meta?.pin || null,
      serialNumber: txn.meta?.serialNumber || null,
      electricityToken: txn.meta?.electricityToken || null,
      electricityUnits: txn.meta?.electricityUnits || null,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
