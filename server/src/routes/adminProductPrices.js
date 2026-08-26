import { Router } from "express";
import { body, validationResult } from "express-validator";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { ApiError } from "../middleware/errorHandler.js";
import { ProductPrice } from "../models/ProductPrice.js";
import { resolveProviderId, listExtraProviders, MASKAWASUB_NETWORK } from "../services/maskawasub.js";
import { listDataCatalog, getAirtimeRate } from "../services/maskawasubPricing.js";
import { resolveSetsubProviderId } from "../services/setsub.js";
import { listSetsubCatalog, getElectricityRate, listSetsubBroadbandCatalog } from "../services/setsubPricing.js";
import { setsubDataPlans } from "../services/setsub.js";

const router = Router();

router.get("/airtime", requireAdmin, async (req, res, next) => {
  try {
    const extras = await listExtraProviders("network");
    const networks = [...Object.keys(MASKAWASUB_NETWORK), ...extras.map((e) => e.id)];
    const rows = await Promise.all(
      networks.map(async (network) => {
        const rate = await getAirtimeRate(network);
        return { network, serviceID: network, buyingPrice: rate.buyingPrice, sellingPrice: rate.sellingPrice, apiPrice: rate.apiPrice };
      })
    );
    res.json({ rows });
  } catch (err) {
    next(err);
  }
});

router.get("/data/:network", requireAdmin, async (req, res, next) => {
  try {
    const networkKey = req.params.network.toLowerCase();
    if (!(await resolveProviderId("network", networkKey))) throw new ApiError(400, `Unknown network: ${req.params.network}`);
    const rows = await listDataCatalog(networkKey);
    res.json({ rows });
  } catch (err) {
    next(err);
  }
});

router.get("/cable/:provider", requireAdmin, async (req, res, next) => {
  try {
    const serviceID = await resolveSetsubProviderId("cable", req.params.provider);
    if (!serviceID) throw new ApiError(400, `Unknown cable provider: ${req.params.provider}`);
    const rows = await listSetsubCatalog("cable", serviceID);
    // ProductPrice rows are keyed by Setsub's resolved serviceID ("dstv"),
    // not the display name in the URL ("DSTV") — returned so the frontend's
    // manual "add a plan" form submits the id that actually matches what
    // resolveSetsubPlanPrice looks up at purchase time, not the display label.
    res.json({ rows, serviceID });
  } catch (err) {
    next(err);
  }
});

// Electricity has one shared rate across every disco (a customer types any
// face value, no per-plan catalog) — a single row, not one per provider
// like airtime's per-network rows.
router.get("/electricity", requireAdmin, async (req, res, next) => {
  try {
    const rate = await getElectricityRate();
    res.json({ row: { buyingPrice: rate.buyingPrice, sellingPrice: rate.sellingPrice, apiPrice: rate.apiPrice } });
  } catch (err) {
    next(err);
  }
});

// Mifi/router broadband plans, plus GLO's Campus Booster data promo — see
// services/setsubPricing.js's fetchBroadbandVariations for how these are
// matched (Setsub's own `category` field, confirmed live, 2026-08-26). Not
// Maskawasub's /data catalog above — a genuinely separate Setsub catalog.
router.get("/broadband/:network", requireAdmin, async (req, res, next) => {
  try {
    const networkKey = req.params.network.toLowerCase();
    const rows = await listSetsubBroadbandCatalog(networkKey);
    res.json({ rows });
  } catch (err) {
    next(err);
  }
});

// TEMPORARY diagnostic — Campus Booster stopped showing again; checking
// whether it dropped out of Setsub's live GLO catalog or something else is
// swallowing an error. Remove after use.
router.get("/_debug/raw-data/:network", requireAdmin, async (req, res, next) => {
  try {
    const all = await setsubDataPlans();
    const plans = all[req.params.network.toLowerCase()] || [];
    res.json({ count: plans.length, plans });
  } catch (err) {
    res.status(500).json({ debugError: err.message, debugStack: err.stack });
  }
});

router.get("/exam", requireAdmin, async (req, res, next) => {
  try {
    const [waecRows, jambRows] = await Promise.all([listSetsubCatalog("exam", "waec"), listSetsubCatalog("exam", "jamb")]);
    res.json({ rows: [...waecRows, ...jambRows] });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/",
  requireAdmin,
  [
    body("id").optional().isMongoId(),
    body("category").isIn(["airtime", "data", "cable", "exam", "electricity", "broadband"]),
    body("serviceID").isString().trim().notEmpty(),
    body("key").isString().trim().notEmpty(),
    body("label").optional().isString().trim(),
    body("buyingPrice").isFloat({ min: 0 }),
    body("sellingPrice").isFloat({ min: 0 }),
    body("apiPrice").isFloat({ min: 0 }),
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    try {
      const { id, category, serviceID, key, label, buyingPrice, sellingPrice, apiPrice } = req.body;

      // Editing an existing row (including changing its `key` — the actual
      // provider plan id used at purchase time: Maskawasub's for data, see
      // maskawasubPricing.js's resolveDataPlanPrice; Setsub's for cable/exam,
      // see setsubPricing.js's resolveSetsubPlanPrice) — `key` can't be part
      // of the lookup filter here the way the upsert path below uses it, or
      // "changing the id" would just create a second row instead of
      // renaming the existing one.
      if (id) {
        const row = await ProductPrice.findByIdAndUpdate(
          id,
          { category, serviceID, key, label: label || "", buyingPrice, sellingPrice, apiPrice },
          { new: true }
        );
        if (!row) throw new ApiError(404, "Plan not found.");
        return res.json({ success: true, row });
      }

      // No id — either a brand new manually-added plan (AddPlanForm) or a
      // sync from the live Maskawasub catalog, both keyed by
      // {serviceID, key} since that's the natural identity before a row
      // (and therefore an _id) exists yet.
      const row = await ProductPrice.findOneAndUpdate(
        { serviceID, key },
        { category, serviceID, key, label: label || "", buyingPrice, sellingPrice, apiPrice },
        { new: true, upsert: true }
      );
      res.json({ success: true, row });
    } catch (err) {
      next(err);
    }
  }
);

router.post("/:id/toggle", requireAdmin, async (req, res, next) => {
  try {
    const row = await ProductPrice.findById(req.params.id);
    if (!row) throw new ApiError(404, "Plan not found.");
    row.active = !row.active;
    await row.save();
    res.json({ success: true, active: row.active });
  } catch (err) {
    next(err);
  }
});

// Hide/show every plan in a whole type group at once (e.g. all of a
// network's "SME" plans) — one bulk update rather than N individual toggle
// calls. Operates on the same `active` field the per-plan toggle above
// does, so an admin can still flip any single plan back afterward; there's
// no separate "category active" concept to keep in sync.
router.post(
  "/bulk-toggle",
  requireAdmin,
  [
    body("ids").isArray({ min: 1 }),
    body("ids.*").isMongoId(),
    body("active").isBoolean(),
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });

    try {
      const { ids, active } = req.body;
      await ProductPrice.updateMany({ _id: { $in: ids } }, { active });
      res.json({ success: true, active, count: ids.length });
    } catch (err) {
      next(err);
    }
  }
);

export default router;
