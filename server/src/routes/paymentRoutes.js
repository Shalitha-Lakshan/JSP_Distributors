const express = require("express");
const {
  receivePayment,
  getPayment,
  listPayments,
  listPaymentsByCustomer,
  updateChequeStatus
} = require("../controllers/paymentController");
const { requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();

router.post("/receive", requireAuth, receivePayment);
router.get("/", requireAuth, listPayments);
router.get("/customer/:customerId", requireAuth, listPaymentsByCustomer);
router.patch(
  "/:id/cheque-status",
  requireAuth,
  requireRole(["admin", "manager"]),
  updateChequeStatus
);
router.get("/:id", requireAuth, getPayment);

module.exports = router;
