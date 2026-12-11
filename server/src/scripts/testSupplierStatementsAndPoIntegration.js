/**
 * JSP DISTRIBUTORS - COMPANY RETURN STATEMENTS (SRI-*) & STOCK REQUISITIONS (PO-*) INTEGRATION TEST
 *
 * Verifies:
 *   1. Company Return Statement (SRI-*) generation and settlement lifecycle:
 *      - Dispatched -> Acknowledged -> Settled (with creditNoteRef & settlementNotes)
 *      - RBAC blocking rep role (403)
 *      - Blocking downgrade of settled statement (400)
 *   2. Replenishment Summary, Stock Order (PO-*) creation, status updates & One-Click FIFO Intake:
 *      - GET /api/stock/replenishment-summary categorizes Out-of-Stock, Low-Stock, and Pending Order Needs
 *      - POST /api/stock/requisitions creates PO-* with authoritative totals
 *      - PATCH /api/stock/requisitions/:id/status transitions draft -> sent (and cancel guardrails)
 *      - POST /api/stock/requisitions/:id/receive creates FIFO StockBatch docs, increments Product.totalStock,
 *        updates prices & expiry dates, and blocks duplicate receiving (400)
 *      - Route RBAC middleware guards block rep users (403)
 */

const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const User = require("../models/User");
const Customer = require("../models/Customer");
const Category = require("../models/Category");
const Product = require("../models/Product");
const StockBatch = require("../models/StockBatch");
const Order = require("../models/Order");
const Return = require("../models/Return");
const SupplierReturn = require("../models/SupplierReturn");
const PurchaseOrder = require("../models/PurchaseOrder");

const stockRoutes = require("../routes/stockRoutes");
const returnRoutes = require("../routes/returnRoutes");
const { requireRole } = require("../middleware/auth");

const {
  dispatchToSupplier,
  updateSupplierReturnStatus
} = require("../controllers/returnController");

const {
  getReplenishmentSummary,
  createRequisition,
  listRequisitions,
  getRequisitionById,
  updateRequisitionStatus,
  receiveRequisition
} = require("../controllers/purchaseOrderController");

const QA_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  "mongodb://127.0.0.1:27017/jsp_distributors_qa_test";

let passed = 0;
let failed = 0;

function assert(condition, label, details = "") {
  if (condition) {
    console.log(`  [PASS] ${label}`);
    passed++;
  } else {
    console.error(`  [FAIL] ${label}: ${details}`);
    failed++;
    throw new Error(`Assertion failed: ${label} - ${details}`);
  }
}

function mockRes() {
  return {
    statusCode: 200,
    data: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.data = payload;
      return this;
    }
  };
}

async function runSuite() {
  console.log("\n===============================================================================");
  console.log("   COMPANY RETURN STATEMENTS (SRI-*) & STOCK REQUISITIONS (PO-*) TEST SUITE    ");
  console.log("===============================================================================\n");

  await mongoose.connect(QA_URI);
  console.log("Connected to QA Database:", QA_URI, "\n");

  const ts = Date.now();
  const cleanup = {
    users: [],
    customers: [],
    categories: [],
    products: [],
    batches: [],
    orders: [],
    returns: [],
    supplierReturns: [],
    pos: []
  };

  try {
    // -------------------------------------------------------------------------
    // SETUP
    // -------------------------------------------------------------------------
    const hash = await bcrypt.hash("Test@123", 10);
    const admin = await User.create({
      name: `Admin ${ts}`,
      email: `adm_po_${ts}@jsp.com`,
      passwordHash: hash,
      role: "admin",
      approvalStatus: "approved",
      status: "active"
    });
    const manager = await User.create({
      name: `Manager ${ts}`,
      email: `mgr_po_${ts}@jsp.com`,
      passwordHash: hash,
      role: "manager",
      approvalStatus: "approved",
      status: "active"
    });
    const rep = await User.create({
      name: `Rep ${ts}`,
      email: `rep_po_${ts}@jsp.com`,
      passwordHash: hash,
      role: "rep",
      approvalStatus: "approved",
      status: "active"
    });
    cleanup.users.push(admin._id, manager._id, rep._id);

    const customer = await Customer.create({
      name: `PO Test Shop ${ts}`,
      code: `POSHOP-${ts}`,
      phone: "0771234567",
      address: "Kandy Road",
      customerType: "retail"
    });
    cleanup.customers.push(customer._id);

    const category = await Category.create({
      name: `PO Spices ${ts}`,
      description: "Test spices"
    });
    cleanup.categories.push(category._id);

    const prodOut = await Product.create({
      itemCode: `PO-OUT-${ts}`,
      productName: `Pepper Powder ${ts}`,
      variant: "100g",
      displayName: `Pepper Powder ${ts} 100g`,
      category: category._id,
      supplier: "Ruhunu Foods",
      currentBillingPrice: 180,
      currentSellingPrice: 220,
      totalStock: 0,
      reorderLevel: 15,
      status: "active"
    });
    const prodLow = await Product.create({
      itemCode: `PO-LOW-${ts}`,
      productName: `Turmeric Powder ${ts}`,
      variant: "100g",
      displayName: `Turmeric Powder ${ts} 100g`,
      category: category._id,
      supplier: "Ruhunu Foods",
      currentBillingPrice: 140,
      currentSellingPrice: 175,
      totalStock: 5,
      reorderLevel: 15,
      status: "active"
    });
    const prodHealthyRuhunu = await Product.create({
      itemCode: `PO-OK-${ts}`,
      productName: `Cinnamon Sticks ${ts}`,
      variant: "50g",
      displayName: `Cinnamon Sticks ${ts} 50g`,
      category: category._id,
      supplier: "Ruhunu Foods",
      currentBillingPrice: 200,
      currentSellingPrice: 250,
      totalStock: 80,
      reorderLevel: 10,
      status: "active"
    });
    const prodHealthyGaja = await Product.create({
      itemCode: `PO-GAJ-${ts}`,
      productName: `Gaja Noodles ${ts}`,
      variant: "400g",
      displayName: `Gaja Noodles ${ts} 400g`,
      category: category._id,
      supplier: "Gajamuthu Foods",
      currentBillingPrice: 250,
      currentSellingPrice: 300,
      totalStock: 60,
      reorderLevel: 10,
      status: "active"
    });
    cleanup.products.push(prodOut._id, prodLow._id, prodHealthyRuhunu._id, prodHealthyGaja._id);

    const pendingOrder = await Order.create({
      orderNo: `ORD-PO-${ts}`,
      customer: customer._id,
      salesRep: rep._id,
      items: [
        {
          productId: prodLow._id,
          itemCode: prodLow.itemCode,
          itemName: prodLow.displayName,
          quantity: 12,
          unitPrice: 140,
          sellingPrice: 175,
          billingPrice: 140,
          lineTotal: 1680
        }
      ],
      orderTotal: 1680,
      netTotal: 1680,
      orderStatus: "pending_delivery"
    });
    cleanup.orders.push(pendingOrder._id);

    // -------------------------------------------------------------------------
    // SECTION 1: ROUTE REGISTRATION & RBAC
    // -------------------------------------------------------------------------
    console.log(">>> Section 1: Route Registration & RBAC Guards <<<");
    const stockRoutePaths = stockRoutes.stack.filter((l) => l.route).map((l) => l.route.path);
    const returnRoutePaths = returnRoutes.stack.filter((l) => l.route).map((l) => l.route.path);

    assert(stockRoutePaths.includes("/replenishment-summary"), "GET /replenishment-summary registered on stockRoutes");
    assert(stockRoutePaths.includes("/requisitions"), "GET/POST /requisitions registered on stockRoutes");
    assert(stockRoutePaths.includes("/requisitions/:id/receive"), "POST /requisitions/:id/receive registered on stockRoutes");
    assert(stockRoutePaths.includes("/requisitions/:id/status"), "PATCH /requisitions/:id/status registered on stockRoutes");
    assert(returnRoutePaths.includes("/supplier-returns/:id/status"), "PATCH /supplier-returns/:id/status registered on returnRoutes");

    const roleGuard = requireRole(["admin", "manager"]);
    const rbacRes = mockRes();
    let rbacNextCalled = false;
    roleGuard({ user: rep }, rbacRes, () => {
      rbacNextCalled = true;
    });
    assert(rbacRes.statusCode === 403 && !rbacNextCalled, "RBAC blocks sales rep (403) from admin/manager endpoints");

    // -------------------------------------------------------------------------
    // SECTION 2: COMPANY RETURN STATEMENT (SRI-*) & SETTLEMENT WORKFLOW
    // -------------------------------------------------------------------------
    console.log("\n>>> Section 2: Company Return Statement (SRI-*) & Status Settlement <<<");
    const retDoc = await Return.create({
      invoiceNo: `INV-RET-${ts}`,
      customer: customer._id,
      cashier: rep._id,
      returnSource: "direct",
      collectionStatus: "collected",
      returnTotal: 700,
      status: "pending",
      inspectionStatus: "rejected",
      items: [
        {
          productId: prodLow._id,
          itemCode: prodLow.itemCode,
          itemName: prodLow.displayName,
          quantity: 5,
          returnPrice: 140,
          returnTotal: 700,
          condition: "expired",
          reason: "Past expiry",
          status: "pending",
          inspectionStatus: "rejected",
          approvedResellableQty: 0,
          rejectedQty: 5
        }
      ]
    });
    cleanup.returns.push(retDoc._id);

    const dispRes = mockRes();
    await dispatchToSupplier(
      {
        user: manager,
        body: {
          supplierName: "Ruhunu Foods",
          transportRef: "Lorry WP-9988",
          dispatchItems: [
            { returnId: retDoc._id.toString(), itemCode: prodLow.itemCode, condition: "expired" }
          ]
        }
      },
      dispRes
    );
    assert(dispRes.statusCode === 201, "Company Return Statement (SRI-*) created (201)", JSON.stringify(dispRes.data));
    const sri = dispRes.data;
    cleanup.supplierReturns.push(sri._id);
    assert(sri.supplierInvoiceNo.startsWith("SRI-"), "Statement number has SRI-* prefix");
    assert(sri.status === "dispatched", "Initial statement status is 'dispatched'");
    assert(sri.transportRef === "Lorry WP-9988", "transportRef stored on statement");
    assert(Boolean(sri.reportingMonth), "reportingMonth auto-populated");

    // Rep blocked at controller level
    const repStatusRes = mockRes();
    await updateSupplierReturnStatus(
      { user: rep, params: { id: sri._id.toString() }, body: { status: "acknowledged" } },
      repStatusRes
    );
    assert(repStatusRes.statusCode === 403, "Rep blocked from updating statement status (403)");

    // Manager marks Acknowledged
    const ackRes = mockRes();
    await updateSupplierReturnStatus(
      { user: manager, params: { id: sri._id.toString() }, body: { status: "acknowledged" } },
      ackRes
    );
    assert(ackRes.statusCode === 200, "Manager marks statement acknowledged (200)");
    assert(ackRes.data.supplierReturn.status === "acknowledged", "Statement status updated to 'acknowledged'");
    assert(Boolean(ackRes.data.supplierReturn.acknowledgedAt), "acknowledgedAt timestamp stamped");

    // Admin marks Settled with Credit Note ref
    const settleRes = mockRes();
    await updateSupplierReturnStatus(
      {
        user: admin,
        params: { id: sri._id.toString() },
        body: {
          status: "settled",
          creditNoteRef: "CN-RUH-2026-101",
          settlementNotes: "Adjusted on lorry invoice #554"
        }
      },
      settleRes
    );
    assert(settleRes.statusCode === 200, "Admin marks statement settled (200)");
    assert(settleRes.data.supplierReturn.status === "settled", "Statement status updated to 'settled'");
    assert(settleRes.data.supplierReturn.creditNoteRef === "CN-RUH-2026-101", "creditNoteRef saved");
    assert(settleRes.data.supplierReturn.settlementNotes.includes("554"), "settlementNotes saved");

    // Block reverting settled statement
    const revertRes = mockRes();
    await updateSupplierReturnStatus(
      { user: admin, params: { id: sri._id.toString() }, body: { status: "dispatched" } },
      revertRes
    );
    assert(revertRes.statusCode === 400, "Reverting settled statement is blocked (400)");

    // -------------------------------------------------------------------------
    // SECTION 3: REPLENISHMENT SUMMARY, PO-* CREATION & ONE-CLICK FIFO INTAKE
    // -------------------------------------------------------------------------
    console.log("\n>>> Section 3: Replenishment Summary, Stock Orders (PO-*) & FIFO Intake <<<");
    const replRes = mockRes();
    await getReplenishmentSummary({ user: manager, query: { supplier: "Ruhunu Foods" } }, replRes);
    assert(replRes.statusCode === 200, "GET /api/stock/replenishment-summary returns 200");

    const foundOut = replRes.data.outOfStock.find((i) => i.itemCode === prodOut.itemCode);
    const foundLow = replRes.data.lowStock.find((i) => i.itemCode === prodLow.itemCode);
    const foundPending = replRes.data.pendingOrderNeeds.find((i) => i.itemCode === prodLow.itemCode);
    const foundHealthyRuhunu = replRes.data.allProducts.find((i) => i.itemCode === prodHealthyRuhunu.itemCode);
    const foundGaja = replRes.data.allProducts.find((i) => i.itemCode === prodHealthyGaja.itemCode);

    assert(Boolean(foundOut) && foundOut.suggestedQty > 0, "Out-of-stock product listed with positive suggestedQty");
    assert(Boolean(foundLow) && foundLow.currentStock === 5, "Low-stock product listed accurately");
    assert(Boolean(foundPending) && foundPending.pendingOrderDemand === 12, "Pending van order demand (12) aggregated on low-stock product");
    assert(Boolean(foundHealthyRuhunu) && foundHealthyRuhunu.suggestedQty === 0, "Healthy in-stock product returned in allProducts with suggestedQty === 0");
    assert(!foundGaja, "Supplier filter excludes Gajamuthu Foods items when querying Ruhunu Foods");

    // Create strictly quantity-only PO-* requisition (only productId and orderQty — no prices!)
    const createPoRes = mockRes();
    await createRequisition(
      {
        user: manager,
        body: {
          supplier: "Ruhunu Foods",
          status: "draft",
          notes: "Quantity-only catalog order",
          items: [
            { productId: prodOut._id, orderQty: 30 },
            { productId: prodLow._id, orderQty: 25 },
            { productId: prodHealthyRuhunu._id, orderQty: 10 }
          ]
        }
      },
      createPoRes
    );
    assert(createPoRes.statusCode === 201, "POST /api/stock/requisitions creates quantity-only PO (201)", JSON.stringify(createPoRes.data));
    const po = createPoRes.data;
    cleanup.pos.push(po._id);
    assert(po.poNo.startsWith("PO-"), "Generated PO number has PO-* prefix");
    assert(po.status === "draft", "PO saved as draft");
    assert(po.items.length === 3 && po.totalAmount === 0, "Quantity-only PO stores 3 items with totalAmount = 0 prior to receiving", `items=${po.items.length}, total=${po.totalAmount}`);

    // List & Get by ID
    const listPoRes = mockRes();
    await listRequisitions({ user: manager, query: { supplier: "Ruhunu Foods" } }, listPoRes);
    assert(listPoRes.statusCode === 200 && listPoRes.data.some((p) => p._id.toString() === po._id.toString()), "GET /api/stock/requisitions lists created PO");

    const getPoRes = mockRes();
    await getRequisitionById({ user: manager, params: { id: po._id.toString() } }, getPoRes);
    assert(getPoRes.statusCode === 200 && getPoRes.data.poNo === po.poNo, "GET /api/stock/requisitions/:id returns created PO");

    // Update status draft -> sent
    const sendPoRes = mockRes();
    await updateRequisitionStatus(
      { user: manager, params: { id: po._id.toString() }, body: { status: "sent" } },
      sendPoRes
    );
    assert(sendPoRes.statusCode === 200 && sendPoRes.data.status === "sent" && Boolean(sendPoRes.data.sentAt), "PATCH status transitions PO draft -> sent with sentAt");

    // One-Click Stock Intake (POST /api/stock/requisitions/:id/receive)
    const exp1 = "2027-06-30";
    const exp2 = "2027-09-15";
    const recvRes = mockRes();
    await receiveRequisition(
      {
        user: admin,
        params: { id: po._id.toString() },
        body: {
          receivedDate: "2026-12-11",
          notes: "Lorry INV-778",
          items: [
            { productId: prodOut._id, receivedQty: 30, billingPrice: 185, sellingPrice: 230, expiryDate: exp1 },
            { productId: prodLow._id, receivedQty: 20, billingPrice: 140, sellingPrice: 180, expiryDate: exp2 },
            { productId: prodHealthyRuhunu._id, receivedQty: 10, billingPrice: 200, sellingPrice: 250, expiryDate: exp2 }
          ]
        }
      },
      recvRes
    );
    assert(recvRes.statusCode === 200, "POST /api/stock/requisitions/:id/receive succeeds (200)", JSON.stringify(recvRes.data));
    assert(recvRes.data.createdBatches.length === 3, "Created 3 FIFO StockBatch records");
    recvRes.data.createdBatches.forEach((b) => cleanup.batches.push(b._id));
    assert(recvRes.data.purchaseOrder.status === "received", "PO marked status='received'");
    assert(recvRes.data.totalReceivedUnits === 60, "totalReceivedUnits = 60 (30 + 20 + 10)");

    const prodOutAfter = await Product.findById(prodOut._id);
    const prodLowAfter = await Product.findById(prodLow._id);
    assert(prodOutAfter.totalStock === 30, "prodOut.totalStock incremented 0 -> 30", `got ${prodOutAfter.totalStock}`);
    assert(prodOutAfter.currentBillingPrice === 185 && prodOutAfter.currentSellingPrice === 230, "prodOut prices updated from received batch");
    assert(prodLowAfter.totalStock === 25, "prodLow.totalStock incremented 5 -> 25", `got ${prodLowAfter.totalStock}`);

    const batchOut = await StockBatch.findById(recvRes.data.createdBatches[0]._id);
    assert(batchOut && batchOut.remainingQty === 30 && batchOut.billingPrice === 185, "FIFO StockBatch has exact remainingQty and billingPrice");

    // Block duplicate receive (idempotency / anti-double-stocking)
    const dupRecvRes = mockRes();
    await receiveRequisition({ user: admin, params: { id: po._id.toString() }, body: {} }, dupRecvRes);
    assert(dupRecvRes.statusCode === 400, "Repeated receive on already-received PO blocked (400)");
    assert((await Product.findById(prodOut._id)).totalStock === 30, "Product stock NOT double-incremented");

    // Cancel PO & verify cancelled PO cannot be received
    const cancelPoCreate = mockRes();
    await createRequisition(
      {
        user: manager,
        body: {
          supplier: "Gajamuthu Foods",
          items: [{ productId: prodHealthyGaja._id, orderQty: 10 }]
        }
      },
      cancelPoCreate
    );
    const po2 = cancelPoCreate.data;
    cleanup.pos.push(po2._id);

    const cancelStatusRes = mockRes();
    await updateRequisitionStatus(
      { user: manager, params: { id: po2._id.toString() }, body: { status: "cancelled" } },
      cancelStatusRes
    );
    assert(cancelStatusRes.statusCode === 200 && cancelStatusRes.data.status === "cancelled", "PO cancelled successfully");

    const recvCancelledRes = mockRes();
    await receiveRequisition({ user: manager, params: { id: po2._id.toString() }, body: {} }, recvCancelledRes);
    assert(recvCancelledRes.statusCode === 400, "Receiving a cancelled PO is blocked (400)");

    console.log("\n===============================================================================");
    console.log(`   STATEMENTS & PO INTEGRATION TEST PASSED: ${passed} passed, ${failed} failed`);
    console.log("===============================================================================\n");
  } finally {
    if (cleanup.pos.length) await PurchaseOrder.deleteMany({ _id: { $in: cleanup.pos } });
    if (cleanup.supplierReturns.length) await SupplierReturn.deleteMany({ _id: { $in: cleanup.supplierReturns } });
    if (cleanup.returns.length) await Return.deleteMany({ _id: { $in: cleanup.returns } });
    if (cleanup.orders.length) await Order.deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.batches.length) await StockBatch.deleteMany({ _id: { $in: cleanup.batches } });
    if (cleanup.products.length) await Product.deleteMany({ _id: { $in: cleanup.products } });
    if (cleanup.categories.length) await Category.deleteMany({ _id: { $in: cleanup.categories } });
    if (cleanup.customers.length) await Customer.deleteMany({ _id: { $in: cleanup.customers } });
    if (cleanup.users.length) await User.deleteMany({ _id: { $in: cleanup.users } });
    await mongoose.disconnect();
  }
}

runSuite()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nFATAL TEST ERROR:", err);
    process.exit(1);
  });
