import { Router } from "express";
import { body, validationResult } from "express-validator";
import { requireAdmin } from "../middleware/requireAdmin.js";
import { ApiError } from "../middleware/errorHandler.js";
import { ProductPrice } from "../models/ProductPrice.js";
import { resolveProviderId, listExtraProviders, MASKAWASUB_NETWORK } from "../services/maskawasub.js";
import { listDataCatalog, getAirtimeRate } from "../services/maskawasubPricing.js";
import { resolveSetsubProviderId } from "../services/setsub.js";
import { listSetsubCatalog, getElectricityRate, listSetsubBroadbandCatalog } from "../services/setsubPricing.js";
import { getSettings } from "../services/settings.js";
import { syncPrices, approvePendingCost } from "../services/priceSync.js";

const router = Router();

// ---- Auto-pricing (services/pricingRules.js, services/priceSync.js) ----

router.get("/auto-pricing", requireAdmin, async (req, res, next) => {
  try {
    const settings = await getSettings();
    res.json({ autoPricing: settings.autoPricing, status: settings.priceSyncStatus });
  } catch (err) {
    next(err);
  }
});

router.patch(
  "/auto-pricing",
  requireAdmin,
  [
    body("enabled").isBoolean(),
    body("minProfit").isFloat({ min: 0, max: 100000 }),
    body("holdDropPercent").isFloat({ min: 1, max: 100 }),
    body("rules").isArray({ min: 1, max: 100 }),
    body("rules.*.category").isIn(["data", "broadband"]),
    body("rules.*.network").isString().trim().notEmpty(),
    body("rules.*.planType").isString().trim().notEmpty(),
    body("rules.*.percent").isFloat({ min: 0, max: 100 }).withMessage("Each margin must be between 0% and 100%."),
  ],
  async (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
    try {
      const { enabled, minProfit, holdDropPercent, rules } = req.body;
      const settings = await getSettings();
      settings.autoPricing = {
        enabled, minProfit, holdDropPercent,
        rules: rules.map((r) => ({
          category: r.category,
          network: r.network.trim().toLowerCase() === "*" ? "*" : r.network.trim().toLowerCase(),
          planType: r.planType.trim().toUpperCase(),
          percent: Number(r.percent),
        })),
      };
      await settings.save();
      res.json({ success: true, autoPricing: settings.autoPricing });
    } catch (err) {
      next(err);
    }
  }
);

// Runs the same sync as the hourly job; dryRun previews without saving.
router.post("/sync", requireAdmin, [body("dryRun").optional().isBoolean()], async (req, res, next) => {
  try {
    const result = await syncPrices({ dryRun: !!req.body.dryRun, trigger: `admin ${req.uid}` });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/lock", requireAdmin, [body("locked").isBoolean()], async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: errors.array()[0].msg });
  try {
    const row = await ProductPrice.findByIdAndUpdate(req.params.id, { priceLocked: req.body.locked }, { new: true });
    if (!row) throw new ApiError(404, "Plan not found.");
    res.json({ success: true, priceLocked: row.priceLocked });
  } catch (err) {
    next(err);
  }
});

router.post("/:id/approve-cost", requireAdmin, async (req, res, next) => {
  try {
    const row = await approvePendingCost(req.params.id);
    if (!row) throw new ApiError(404, "No pending price change for this plan.");
    res.json({ success: true, row });
  } catch (err) {
    next(err);
  }
});

router.get("/airtime", requireAdmin, async (req, res, next) => {
  try {
    const extras = await listExtraProviders("network");
    const networks = [...Object.keys(MASKAWASUB_NETWORK), ...extras.map((e) => e.id)];
    const rows = await Promise.all(
      networks.map(async (network) => {
        const rate = await getAirtimeRate(network);
        // id + pendingCost so a held rate change can be approved from the page.
        const stored = await ProductPrice.findOne({ category: "airtime", serviceID: network, key: network }).select("_id pendingCost").lean();
        return {
          network, serviceID: network, buyingPrice: rate.buyingPrice, sellingPrice: rate.sellingPrice, apiPrice: rate.apiPrice,
          id: stored?._id, pendingCost: stored?.pendingCost ?? null,
        };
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
    res.json({ row: { id: rate._id, buyingPrice: rate.buyingPrice, sellingPrice: rate.sellingPrice, apiPrice: rate.apiPrice, pendingCost: rate.pendingCost ?? null } });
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
        // A hand-set selling price on a rule-priced plan locks it, so the
        // hourly sync doesn't overwrite the admin's choice an hour later.
        const before = await ProductPrice.findById(id).select("sellingPrice").lean();
        const lock =
          (category === "data" || category === "broadband") && before && Math.abs(before.sellingPrice - sellingPrice) > 0.009
            ? { priceLocked: true }
            : {};
        const row = await ProductPrice.findByIdAndUpdate(
          id,
          { category, serviceID, key, label: label || "", buyingPrice, sellingPrice, apiPrice, ...lock },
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
        {
          $set: { category, serviceID, key, label: label || "", buyingPrice, sellingPrice, apiPrice },
          // Hand-added plans are never auto-hidden for missing from the provider list.
          $setOnInsert: { manual: true },
        },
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
