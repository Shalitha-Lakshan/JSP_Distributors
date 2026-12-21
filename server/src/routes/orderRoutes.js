const express = require("express");
const {
  createOrder,
  listOrders,
  getOrder,
  getOrderByIdempotencyKey,
  updateOrder,
  cancelOrder,
  deliverOrder,
  deleteOrder
} = require("../controllers/orderController");
const { requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();

router.get("/", requireAuth, listOrders);
router.post("/", requireAuth, requireRole(["admin", "manager", "rep"]), createOrder);
router.get("/by-idempotency/:key", requireAuth, getOrderByIdempotencyKey);
router.get("/:id", requireAuth, getOrder);
router.put("/:id", requireAuth, requireRole(["admin", "manager", "rep"]), updateOrder);
router.patch("/:id/cancel", requireAuth, cancelOrder);
router.post("/:id/deliver", requireAuth, deliverOrder);
router.delete("/:id", requireAuth, requireRole(["admin", "manager"]), deleteOrder);

module.exports = router;
