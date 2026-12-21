const express = require("express");
const {
  getPendingReturns,
  getDispatchHistory,
  dispatchToSupplier,
  createCustomerReturn,
  getCustomerReturns,
  getActiveTripReturns,
  getEligibleInvoices,
  getPendingInspectionReturns,
  inspectReturn,
  getInspectionHistory,
  getReturnsSummary,
  getMonthlySupplierSummary,
  receiveReturnsAtWarehouse,
  updateSupplierReturnStatus
} = require("../controllers/returnController");
const { requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();

// Authoritative Single Source of Truth for Active Trip Returns
router.get("/active-trip", requireAuth, getActiveTripReturns);
router.get("/active", requireAuth, getActiveTripReturns);

// Summaries & Aggregations
router.get("/summary", requireAuth, getReturnsSummary);
router.get(
  "/monthly-supplier-summary",
  requireAuth,
  requireRole(["admin", "manager"]),
  getMonthlySupplierSummary
);

// Sales Rep & Field Returns
router.get("/", requireAuth, getCustomerReturns);
router.post("/", requireAuth, createCustomerReturn);
router.get("/eligible-invoices/:customerId", requireAuth, getEligibleInvoices);

// Warehouse Handover (Admin / Manager only)
router.post(
  "/:id/receive",
  requireAuth,
  requireRole(["admin", "manager"]),
  receiveReturnsAtWarehouse
);

// Warehouse Inspection Workflow (Manager / Admin only)
router.get(
  "/pending-inspection",
  requireAuth,
  requireRole(["admin", "manager"]),
  getPendingInspectionReturns
);

router.get(
  "/inspections",
  requireAuth,
  requireRole(["admin", "manager"]),
  getInspectionHistory
);

router.post(
  "/:id/inspect",
  requireAuth,
  requireRole(["admin", "manager"]),
  inspectReturn
);

// Admin / Manager Supplier Dispatches
router.get(
  "/pending",
  requireAuth,
  requireRole(["admin", "manager"]),
  getPendingReturns
);

router.get(
  "/dispatched",
  requireAuth,
  requireRole(["admin", "manager"]),
  getDispatchHistory
);

router.post(
  "/dispatch",
  requireAuth,
  requireRole(["admin", "manager"]),
  dispatchToSupplier
);

router.patch(
  "/supplier-returns/:id/status",
  requireAuth,
  requireRole(["admin", "manager"]),
  updateSupplierReturnStatus
);

module.exports = router;
