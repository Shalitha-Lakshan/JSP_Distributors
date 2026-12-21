const express = require("express");
const {
  addStock,
  listBatches,
  listBatchesForProduct,
  lowStock
} = require("../controllers/stockController");
const {
  getReplenishmentSummary,
  createRequisition,
  listRequisitions,
  getRequisitionById,
  updateRequisitionStatus,
  receiveRequisition
} = require("../controllers/purchaseOrderController");
const { requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();

router.post("/add", requireAuth, requireRole(["admin", "manager"]), addStock);
router.get("/batches", requireAuth, listBatches);
router.get("/product/:productId", requireAuth, listBatchesForProduct);
router.get("/low-stock", requireAuth, lowStock);

// Stock Replenishment & Company Stock Orders (PO-*) — Admin / Manager only
router.get(
  "/replenishment-summary",
  requireAuth,
  requireRole(["admin", "manager"]),
  getReplenishmentSummary
);
router.get(
  "/requisitions",
  requireAuth,
  requireRole(["admin", "manager"]),
  listRequisitions
);
router.post(
  "/requisitions",
  requireAuth,
  requireRole(["admin", "manager"]),
  createRequisition
);
router.get(
  "/requisitions/:id",
  requireAuth,
  requireRole(["admin", "manager"]),
  getRequisitionById
);
router.patch(
  "/requisitions/:id/status",
  requireAuth,
  requireRole(["admin", "manager"]),
  updateRequisitionStatus
);
router.post(
  "/requisitions/:id/receive",
  requireAuth,
  requireRole(["admin", "manager"]),
  receiveRequisition
);

module.exports = router;
