/**
 * JSP DISTRIBUTORS - END-TO-END RETURNS LIFECYCLE INTEGRATION TEST
 *
 * Verifies the complete Returns lifecycle across:
 *   1. Order Booking (proposed return) -> Order Delivery (confirm proposed + add on-the-spot delivery return)
 *      - Verifies 1:1 returnId stamping on order.returns[], order.returnItems[], and sale.returns[]
 *      - Verifies NO duplicate Return records and NO premature stock increase / R-INSP batch creation
 *      - Verifies GET /api/returns/active-trip returns all collected returns accurately
 *   2. Order Booking (physically collected booking return) -> Order Delivery (+ extra delivery return)
 *      - Verifies booking return is linked to saleId without duplicating Return doc (returnSource: "booking" preserved)
 *      - Verifies extra on-the-spot delivery return creates a separate Return doc (returnSource: "delivery")
 *   3. Standalone / Direct Return (POST /api/returns) on the same active trip
 *      - Verifies returnSource: "direct", collectionStatus: "collected", tripId linkage
 *      - Verifies all 3 sources (booking, delivery, direct) appear in active-trip & summary endpoints
 *   4. Warehouse Inspection (POST /api/returns/:id/inspect) -> Stock Batch Restoration -> Supplier Dispatch
 *      - Partial approval (3 of 5 resellable approved, 2 rejected) + damaged item rejection (2 units)
 *      - 100% approval on a separate return to verify fully-restocked items are excluded from Supplier Dispatch Queue
 *      - Verifies Product.totalStock increases by EXACTLY approvedResellableQty and R-INSP-* StockBatch created
 *      - Verifies GET /api/returns/pending exposes ONLY rejected/unrestocked units
 *      - Verifies POST /api/returns/dispatch creates SupplierReturn for ONLY rejected/unrestocked units
 *   5. Cancellation Voiding Sync
 *      - Direct sale with returns cancelled before inspection voids linked Return doc
 *      - Voided return excluded from pending-inspection, pending dispatch, and active-trip endpoints
 *      - Pending order with proposed return cancelled voids proposed return cleanly
 */

const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const User = require("../models/User");
const Customer = require("../models/Customer");
const Category = require("../models/Category");
const Product = require("../models/Product");
const StockBatch = require("../models/StockBatch");
const Sale = require("../models/Sale");
const Order = require("../models/Order");
const Return = require("../models/Return");
const SupplierReturn = require("../models/SupplierReturn");
const TripSession = require("../models/TripSession");

const {
  createOrder,
  deliverOrder,
  cancelOrder
} = require("../controllers/orderController");

const {
  createSale,
  cancelSale
} = require("../controllers/salesController");

const {
  getActiveTripReturns,
  createCustomerReturn,
  getReturnsSummary,
  getPendingInspectionReturns,
  getPendingReturns,
  inspectReturn,
  dispatchToSupplier
} = require("../controllers/returnController");

const QA_URI =
  process.env.MONGODB_URI ||
  process.env.MONGO_URI ||
  "mongodb://127.0.0.1:27017/jsp_distributors_qa_test";

let passedCount = 0;
let failedCount = 0;

function assert(condition, testName, details = "") {
  if (condition) {
    console.log(`  [PASS] ${testName}`);
    passedCount++;
  } else {
    console.error(`  [FAIL] ${testName}: ${details}`);
    failedCount++;
    throw new Error(`Assertion failed: ${testName} - ${details}`);
  }
}

function createMockRes() {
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

async function runEndToEndReturnsLifecycleTest() {
  console.log("\n===============================================================================");
  console.log("   JSP DISTRIBUTORS - END-TO-END RETURNS LIFECYCLE INTEGRATION TEST           ");
  console.log("===============================================================================\n");

  await mongoose.connect(QA_URI);
  console.log("Connected to QA Database:", QA_URI, "\n");

  const ts = Date.now();
  const createdIds = {
    users: [],
    customers: [],
    categories: [],
    products: [],
    batches: [],
    trips: [],
    orders: [],
    sales: [],
    returns: [],
    supplierReturns: []
  };

  try {
    // -------------------------------------------------------------------------
    // SETUP
    // -------------------------------------------------------------------------
    console.log(">>> Setup: Creating test rep, manager, customer, products, batches, and active trip <<<");
    const passwordHash = await bcrypt.hash("TestPass@123", 10);

    const rep = await User.create({
      name: `E2E Rep ${ts}`,
      email: `e2e_rep_${ts}@jsp.com`,
      passwordHash,
      role: "rep"
    });
    createdIds.users.push(rep._id);

    const manager = await User.create({
      name: `E2E Manager ${ts}`,
      email: `e2e_mgr_${ts}@jsp.com`,
      passwordHash,
      role: "manager"
    });
    createdIds.users.push(manager._id);

    const customer = await Customer.create({
      name: `E2E Lanka Mart ${ts}`,
      code: `E2E-CUST-${ts}`,
      phone: "0779988776",
      address: "50 Galle Road, Colombo",
      customerType: "retail",
      outstandingBalance: 0
    });
    createdIds.customers.push(customer._id);

    const category = await Category.create({
      name: `E2E Spices ${ts}`,
      description: "Test Category"
    });
    createdIds.categories.push(category._id);

    const prodA = await Product.create({
      itemCode: `E2E-PA-${ts}`,
      productName: `Chilli Powder 100g ${ts}`,
      variant: "100g",
      displayName: `E2E Chilli Powder 100g ${ts}`,
      category: category._id,
      supplier: "Ruhunu Foods",
      unit: "packet",
      currentBillingPrice: 160,
      customerBillingPrice: 160,
      currentSellingPrice: 200,
      totalStock: 100,
      status: "active"
    });
    createdIds.products.push(prodA._id);

    const prodB = await Product.create({
      itemCode: `E2E-PB-${ts}`,
      productName: `Curry Powder 100g ${ts}`,
      variant: "100g",
      displayName: `E2E Curry Powder 100g ${ts}`,
      category: category._id,
      supplier: "Ruhunu Foods",
      unit: "packet",
      currentBillingPrice: 120,
      customerBillingPrice: 120,
      currentSellingPrice: 150,
      totalStock: 100,
      status: "active"
    });
    createdIds.products.push(prodB._id);

    const batchA = await StockBatch.create({
      productId: prodA._id,
      batchNo: `E2E-BA-${ts}`,
      billingPrice: 160,
      sellingPrice: 200,
      quantity: 100,
      remainingQty: 100,
      receivedDate: new Date(),
      createdBy: manager._id
    });
    createdIds.batches.push(batchA._id);

    const batchB = await StockBatch.create({
      productId: prodB._id,
      batchNo: `E2E-BB-${ts}`,
      billingPrice: 120,
      sellingPrice: 150,
      quantity: 100,
      remainingQty: 100,
      receivedDate: new Date(),
      createdBy: manager._id
    });
    createdIds.batches.push(batchB._id);

    const activeTrip = await TripSession.create({
      tripNo: `TRIP-E2E-${ts}`,
      salesRep: rep._id,
      rep: rep._id,
      route: "Colombo South E2E",
      vehicleNumber: "WP-E2E-1001",
      status: "active",
      startTime: new Date()
    });
    createdIds.trips.push(activeTrip._id);

    // -------------------------------------------------------------------------
    // SCENARIO 1: Order Booking (proposed) -> Order Delivery (+ extra delivery return)
    // -------------------------------------------------------------------------
    console.log("\n>>> Scenario 1: Proposed booking return + on-the-spot delivery return <<<");
    const bookRes1 = createMockRes();
    await createOrder(
      {
        user: rep,
        body: {
          customerId: customer._id,
          items: [
            { productId: prodA._id, quantity: 20, sellingPrice: 200 },
            { productId: prodB._id, quantity: 10, sellingPrice: 150 }
          ],
          returns: [
            {
              productId: prodA._id,
              itemCode: prodA.itemCode,
              itemName: prodA.displayName,
              quantity: 5,
              returnPrice: 200,
              condition: "resellable",
              reason: "Excess stock",
              collectionStatus: "proposed",
              collectionConfirmed: false
            }
          ],
          paymentMethod: "cash",
          paidAmount: 4500
        }
      },
      bookRes1
    );

    assert(bookRes1.statusCode === 201, "Scenario 1: Order booked with proposed return (201)", `got ${bookRes1.statusCode}: ${JSON.stringify(bookRes1.data)}`);
    const order1 = bookRes1.data;
    createdIds.orders.push(order1._id);

    const order1Db = await Order.findById(order1._id);
    assert(order1Db.returns.length === 1 && order1Db.returns[0].collectionStatus === "proposed", "Scenario 1: order.returns stores collectionStatus='proposed'");
    assert(order1Db.returnItems.length === 1 && order1Db.returnItems[0].collectionStatus === "proposed", "Scenario 1: order.returnItems synced with collectionStatus='proposed'");
    const preDeliveryReturnDocs = await Return.find({ orderId: order1._id });
    assert(preDeliveryReturnDocs.length === 0, "Scenario 1: Proposed booking return creates 0 Return documents prior to delivery");

    // Deliver Order 1: confirm the proposed return (5 resellable prodA) AND add on-the-spot damaged return (2 damaged prodB)
    const prodABeforeDelivery = (await Product.findById(prodA._id)).totalStock;
    const prodBBeforeDelivery = (await Product.findById(prodB._id)).totalStock;

    const deliverRes1 = createMockRes();
    await deliverOrder(
      {
        user: rep,
        params: { id: order1._id.toString() },
        body: {
          paymentMethod: "cash",
          paidAmount: 4200, // 20*200 + 10*150 = 5500; returns = 5*200 + 2*150 = 1300; net = 4200
          returns: [
            {
              productId: prodA._id,
              itemCode: prodA.itemCode,
              itemName: prodA.displayName,
              quantity: 5,
              returnPrice: 200,
              returnTotal: 1000,
              condition: "resellable",
              reason: "Excess stock confirmed at delivery",
              collectionStatus: "collected",
              collectionConfirmed: true
            },
            {
              productId: prodB._id,
              itemCode: prodB.itemCode,
              itemName: prodB.displayName,
              quantity: 2,
              returnPrice: 150,
              returnTotal: 300,
              condition: "damaged",
              reason: "Damaged pack found at delivery",
              collectionStatus: "collected",
              collectionConfirmed: true
            }
          ]
        }
      },
      deliverRes1
    );

    assert(deliverRes1.statusCode === 200, "Scenario 1: Order delivered successfully (200)", `got ${deliverRes1.statusCode}: ${JSON.stringify(deliverRes1.data)}`);
    const sale1 = deliverRes1.data.sale;
    createdIds.sales.push(sale1._id);

    const deliveryReturns1 = await Return.find({ saleId: sale1._id });
    deliveryReturns1.forEach((r) => createdIds.returns.push(r._id));
    assert(deliveryReturns1.length === 1, "Scenario 1: Exactly 1 Return doc created for newly collected delivery returns (zero duplicates)", `got ${deliveryReturns1.length}`);

    const delRet1 = deliveryReturns1[0];
    assert(delRet1.returnSource === "delivery", "Scenario 1: Return doc has returnSource='delivery'");
    assert(delRet1.collectionStatus === "collected", "Scenario 1: Return doc has collectionStatus='collected'");
    assert(delRet1.inspectionStatus === "pending_inspection", "Scenario 1: Return doc has inspectionStatus='pending_inspection'");
    assert(delRet1.tripId.toString() === activeTrip._id.toString(), "Scenario 1: Return doc linked to rep's activeTrip._id");
    assert(delRet1.orderId.toString() === order1._id.toString(), "Scenario 1: Return doc linked to orderId");
    assert(delRet1.orderNo === order1.orderNo, "Scenario 1: Return doc has orderNo stamped");
    assert(delRet1.invoiceNo === sale1.invoiceNo, "Scenario 1: Return doc has invoiceNo stamped");
    assert(delRet1.items.length === 2, "Scenario 1: Return doc contains both confirmed proposed item and on-the-spot delivery item");

    // Verify 1:1 returnId stamped back onto sale.returns[], order.returns[], order.returnItems[]
    const sale1Db = await Sale.findById(sale1._id);
    const order1AfterDel = await Order.findById(order1._id);
    assert(
      sale1Db.returns.length === 2 &&
        sale1Db.returns.every((r) => r.returnId && r.returnId.toString() === delRet1._id.toString()),
      "Scenario 1: sale.returns[] has 1:1 returnId stamped on all items"
    );
    assert(
      order1AfterDel.returns.length === 2 &&
        order1AfterDel.returns.every((r) => r.returnId && r.returnId.toString() === delRet1._id.toString()),
      "Scenario 1: order.returns[] has 1:1 returnId stamped on all items"
    );
    assert(
      order1AfterDel.returnItems.length === 2 &&
        order1AfterDel.returnItems.every((r) => r.returnId && r.returnId.toString() === delRet1._id.toString()),
      "Scenario 1: order.returnItems[] has 1:1 returnId stamped on all items"
    );

    // Strictly verify NO Immediate Restocking invariant
    // Note: stock was reserved at order booking (100 - 20 = 80 for A, 100 - 10 = 90 for B). Delivery returns MUST NOT increase totalStock!
    const prodAAfterDelivery = (await Product.findById(prodA._id)).totalStock;
    const prodBAfterDelivery = (await Product.findById(prodB._id)).totalStock;
    assert(prodAAfterDelivery === prodABeforeDelivery, "Scenario 1: Product A totalStock did NOT increase on delivery return", `before=${prodABeforeDelivery}, after=${prodAAfterDelivery}`);
    assert(prodBAfterDelivery === prodBBeforeDelivery, "Scenario 1: Product B totalStock did NOT increase on delivery return", `before=${prodBBeforeDelivery}, after=${prodBAfterDelivery}`);
    const premBatches = await StockBatch.find({
      productId: { $in: [prodA._id, prodB._id] },
      batchNo: /^R-INSP-/
    });
    assert(premBatches.length === 0, "Scenario 1: Zero R-INSP-* stock batches exist prior to warehouse inspection");

    // -------------------------------------------------------------------------
    // SCENARIO 2: Order Booking (collected) -> Order Delivery (+ extra delivery return)
    // -------------------------------------------------------------------------
    console.log("\n>>> Scenario 2: Collected booking return + extra delivery return (no duplicates) <<<");
    const bookRes2 = createMockRes();
    await createOrder(
      {
        user: rep,
        body: {
          customerId: customer._id,
          items: [{ productId: prodA._id, quantity: 10, sellingPrice: 200 }],
          returns: [
            {
              productId: prodA._id,
              itemCode: prodA.itemCode,
              itemName: prodA.displayName,
              quantity: 2,
              returnPrice: 200,
              condition: "resellable",
              reason: "Collected at booking",
              collectionStatus: "collected",
              collectionConfirmed: true
            }
          ],
          paymentMethod: "cash",
          paidAmount: 1600
        }
      },
      bookRes2
    );

    assert(bookRes2.statusCode === 201, "Scenario 2: Order booked with collected booking return (201)");
    const order2 = bookRes2.data;
    createdIds.orders.push(order2._id);

    const bookingReturns2 = await Return.find({ orderId: order2._id });
    bookingReturns2.forEach((r) => createdIds.returns.push(r._id));
    assert(bookingReturns2.length === 1, "Scenario 2: 1 Return doc created immediately at booking");
    const bookingRet2Id = bookingReturns2[0]._id.toString();
    assert(bookingReturns2[0].returnSource === "booking", "Scenario 2: Booking Return doc has returnSource='booking'");

    // Deliver Order 2 with the existing booking return (even if payload omits returnId, server matches by itemCode::condition)
    // PLUS an extra on-the-spot expired delivery return
    const deliverRes2 = createMockRes();
    await deliverOrder(
      {
        user: rep,
        params: { id: order2._id.toString() },
        body: {
          paymentMethod: "cash",
          paidAmount: 1450, // 2000 - (400 + 150) = 1450
          returns: [
            {
              productId: prodA._id,
              itemCode: prodA.itemCode,
              itemName: prodA.displayName,
              quantity: 2,
              returnPrice: 200,
              returnTotal: 400,
              condition: "resellable",
              reason: "Collected at booking",
              collectionStatus: "collected",
              collectionConfirmed: true
            },
            {
              productId: prodB._id,
              itemCode: prodB.itemCode,
              itemName: prodB.displayName,
              quantity: 1,
              returnPrice: 150,
              returnTotal: 150,
              condition: "expired",
              reason: "Expired item handed over at delivery",
              collectionStatus: "collected",
              collectionConfirmed: true
            }
          ]
        }
      },
      deliverRes2
    );

    assert(deliverRes2.statusCode === 200, "Scenario 2: Order 2 delivered successfully (200)", `got ${deliverRes2.statusCode}: ${JSON.stringify(deliverRes2.data)}`);
    const sale2 = deliverRes2.data.sale;
    createdIds.sales.push(sale2._id);

    const order2Returns = await Return.find({
      $or: [{ orderId: order2._id }, { saleId: sale2._id }]
    });
    order2Returns.forEach((r) => {
      if (!createdIds.returns.some((id) => id.toString() === r._id.toString())) {
        createdIds.returns.push(r._id);
      }
    });

    assert(order2Returns.length === 2, "Scenario 2: Exactly 2 Return docs exist (1 preserved booking + 1 new delivery, zero duplicates)", `got ${order2Returns.length}`);
    const linkedBookingRet = order2Returns.find((r) => r._id.toString() === bookingRet2Id);
    const newDeliveryRet2 = order2Returns.find((r) => r._id.toString() !== bookingRet2Id);
    assert(
      linkedBookingRet && linkedBookingRet.returnSource === "booking" && linkedBookingRet.saleId.toString() === sale2._id.toString(),
      "Scenario 2: Booking Return doc preserved with returnSource='booking' and linked to saleId"
    );
    assert(
      newDeliveryRet2 && newDeliveryRet2.returnSource === "delivery" && newDeliveryRet2.items.length === 1 && newDeliveryRet2.items[0].condition === "expired",
      "Scenario 2: Extra on-the-spot return created as returnSource='delivery' for expired item"
    );

    // -------------------------------------------------------------------------
    // SCENARIO 3: Standalone / Direct Return (POST /api/returns) on same active trip
    // -------------------------------------------------------------------------
    console.log("\n>>> Scenario 3: Direct/standalone return on same active trip & Active Trip API <<<");
    const directRes = createMockRes();
    await createCustomerReturn(
      {
        user: rep,
        body: {
          customerId: customer._id,
          invoiceNo: sale1.invoiceNo,
          items: [
            {
              productId: prodA._id,
              itemCode: prodA.itemCode,
              itemName: prodA.displayName,
              quantity: 3,
              returnPrice: 200,
              condition: "resellable",
              reason: "Direct return after delivery"
            }
          ]
        }
      },
      directRes
    );

    assert(directRes.statusCode === 201, "Scenario 3: Direct return created successfully (201)", `got ${directRes.statusCode}: ${JSON.stringify(directRes.data)}`);
    const directRet = directRes.data;
    createdIds.returns.push(directRet._id);
    assert(directRet.returnSource === "direct", "Scenario 3: Direct return has returnSource='direct'");
    assert(directRet.collectionStatus === "collected", "Scenario 3: Direct return has collectionStatus='collected'");
    assert(directRet.tripId._id.toString() === activeTrip._id.toString(), "Scenario 3: Direct return linked to activeTrip._id");

    // Verify GET /api/returns/active-trip returns all 4 Return docs across all 3 sources without duplicates
    const activeTripRes = createMockRes();
    await getActiveTripReturns({ user: rep, query: {} }, activeTripRes);
    assert(activeTripRes.statusCode === 200, "Scenario 3: GET /api/returns/active-trip returns 200");
    assert(activeTripRes.data.hasActiveTrip === true, "Scenario 3: active-trip hasActiveTrip=true");
    assert(activeTripRes.data.returns.length === 4, "Scenario 3: active-trip lists all 4 distinct Return docs", `got ${activeTripRes.data.returns.length}`);

    const sources = new Set(activeTripRes.data.returns.map((r) => r.returnSource));
    assert(sources.has("booking") && sources.has("delivery") && sources.has("direct"), "Scenario 3: All 3 sources (booking, delivery, direct) present in active-trip");

    // Units: delRet1 (5 resellable + 2 damaged) + bookingRet2 (2 resellable) + delRet2 (1 expired) + directRet (3 resellable) = 13 units
    // Value: 1300 + 400 + 150 + 600 = 2450
    const sum = activeTripRes.data.summary;
    assert(sum.collectedUnits === 13, "Scenario 3: active-trip summary collectedUnits = 13", `got ${sum.collectedUnits}`);
    assert(sum.totalReturnValue === 2450, "Scenario 3: active-trip summary totalReturnValue = 2450", `got ${sum.totalReturnValue}`);
    assert(
      sum.conditionBreakdown.resellable === 10 &&
        sum.conditionBreakdown.damaged === 2 &&
        sum.conditionBreakdown.expired === 1,
      "Scenario 3: active-trip conditionBreakdown matches (10 resellable, 2 damaged, 1 expired)",
      JSON.stringify(sum.conditionBreakdown)
    );

    const summaryRes = createMockRes();
    await getReturnsSummary({ user: rep, query: { period: "trip" } }, summaryRes);
    assert(summaryRes.statusCode === 200 && summaryRes.data.collectedUnits === 13, "Scenario 3: GET /api/returns/summary matches active-trip collectedUnits=13");

    // -------------------------------------------------------------------------
    // SCENARIO 4: Warehouse Inspection (partial + full) -> Stock Batch -> Supplier Dispatch
    // -------------------------------------------------------------------------
    console.log("\n>>> Scenario 4: Warehouse Inspection, R-INSP Stock Batch Restoration & Supplier Dispatch <<<");
    const stockABeforeInspect = (await Product.findById(prodA._id)).totalStock;
    const stockBBeforeInspect = (await Product.findById(prodB._id)).totalStock;

    // 4a. Inspect delRet1: approve 3 of 5 resellable prodA (reject 2), reject all 2 damaged prodB
    const inspectRes1 = createMockRes();
    await inspectReturn(
      {
        user: manager,
        params: { id: delRet1._id.toString() },
        body: {
          inspections: [
            {
              itemCode: prodA.itemCode,
              condition: "resellable",
              approvedResellableQty: 3,
              rejectedQty: 2,
              rejectionReason: "2 packs have torn seals"
            },
            {
              itemCode: prodB.itemCode,
              condition: "damaged",
              approvedResellableQty: 0,
              rejectedQty: 2,
              rejectionReason: "Damaged outer packaging"
            }
          ],
          inspectionNotes: "Partial approval test"
        }
      },
      inspectRes1
    );

    assert(inspectRes1.statusCode === 200, "Scenario 4: Partial inspection recorded (200)", `got ${inspectRes1.statusCode}: ${JSON.stringify(inspectRes1.data)}`);
    assert(inspectRes1.data.newlyApprovedTotalQty === 3, "Scenario 4: newlyApprovedTotalQty = 3");
    assert(inspectRes1.data.returnRecord.inspectionStatus === "partially_approved", "Scenario 4: delRet1 inspectionStatus = 'partially_approved'");

    // 4b. Inspect directRet: 100% approve all 3 resellable prodA (0 rejected)
    const inspectRes2 = createMockRes();
    await inspectReturn(
      {
        user: manager,
        params: { id: directRet._id.toString() },
        body: {
          inspections: [
            {
              itemCode: prodA.itemCode,
              condition: "resellable",
              approvedResellableQty: 3,
              rejectedQty: 0
            }
          ],
          inspectionNotes: "Full restock approval"
        }
      },
      inspectRes2
    );

    assert(inspectRes2.statusCode === 200, "Scenario 4: 100% approval on directRet recorded (200)");
    assert(inspectRes2.data.returnRecord.inspectionStatus === "approved", "Scenario 4: directRet inspectionStatus = 'approved'");

    // Verify Product.totalStock & R-INSP-* StockBatches
    const stockAAfterInspect = (await Product.findById(prodA._id)).totalStock;
    const stockBAfterInspect = (await Product.findById(prodB._id)).totalStock;
    assert(stockAAfterInspect === stockABeforeInspect + 6, "Scenario 4: Product A totalStock increased by EXACTLY 6 (3 + 3)", `before=${stockABeforeInspect}, after=${stockAAfterInspect}`);
    assert(stockBAfterInspect === stockBBeforeInspect, "Scenario 4: Product B totalStock unchanged (0 approved)");

    const inspBatches = await StockBatch.find({
      productId: prodA._id,
      batchNo: /^R-INSP-/
    });
    inspBatches.forEach((b) => createdIds.batches.push(b._id));
    const totalBatchRestored = inspBatches.reduce((acc, b) => acc + b.remainingQty, 0);
    assert(inspBatches.length === 2 && totalBatchRestored === 6, "Scenario 4: 2 R-INSP-* batches created totaling 6 remainingQty", `count=${inspBatches.length}, total=${totalBatchRestored}`);

    // Verify GET /api/returns/pending (Supplier Dispatch Queue)
    const pendingDispatchRes = createMockRes();
    await getPendingReturns({ user: manager, query: {} }, pendingDispatchRes);
    assert(pendingDispatchRes.statusCode === 200, "Scenario 4: GET /api/returns/pending returns 200");

    const delRet1PendingItems = pendingDispatchRes.data.filter((it) => it.returnId.toString() === delRet1._id.toString());
    const directRetPendingItems = pendingDispatchRes.data.filter((it) => it.returnId.toString() === directRet._id.toString());

    assert(directRetPendingItems.length === 0, "Scenario 4: 100%-approved & restocked directRet is EXCLUDED from Supplier Dispatch Queue", `found ${directRetPendingItems.length}`);
    assert(delRet1PendingItems.length === 2, "Scenario 4: Partially-approved delRet1 exposes its 2 rejected/unrestocked line items", `found ${delRet1PendingItems.length}`);

    const rejProdAItem = delRet1PendingItems.find((it) => it.itemCode === prodA.itemCode);
    const rejProdBItem = delRet1PendingItems.find((it) => it.itemCode === prodB.itemCode);
    assert(rejProdAItem && rejProdAItem.quantity === 2 && rejProdAItem.returnTotal === 400, "Scenario 4: Rejected prodA shows dispatchable quantity=2 (NOT 5) and returnTotal=400", JSON.stringify(rejProdAItem));
    assert(rejProdBItem && rejProdBItem.quantity === 2 && rejProdBItem.returnTotal === 300, "Scenario 4: Rejected damaged prodB shows dispatchable quantity=2 and returnTotal=300", JSON.stringify(rejProdBItem));

    // Dispatch remaining rejected items from delRet1 to supplier
    const dispatchRes = createMockRes();
    await dispatchToSupplier(
      {
        user: manager,
        body: {
          supplierName: "Ruhunu Foods",
          dispatchItems: [
            { returnId: delRet1._id.toString(), itemCode: prodA.itemCode, condition: "resellable" },
            { returnId: delRet1._id.toString(), itemCode: prodB.itemCode, condition: "damaged" }
          ]
        }
      },
      dispatchRes
    );

    assert(dispatchRes.statusCode === 201, "Scenario 4: POST /api/returns/dispatch succeeds (201)", `got ${dispatchRes.statusCode}: ${JSON.stringify(dispatchRes.data)}`);
    const supRet = dispatchRes.data;
    createdIds.supplierReturns.push(supRet._id);
    assert(supRet.totalAmount === 700, "Scenario 4: SupplierReturn totalAmount = 700 (2*200 + 2*150, excluding 3 restocked units)", `got ${supRet.totalAmount}`);
    const supProdA = supRet.items.find((i) => i.itemCode === prodA.itemCode);
    assert(supProdA && supProdA.quantity === 2, "Scenario 4: SupplierReturn quantity for prodA is 2 (rejected units only)", JSON.stringify(supProdA));

    const delRet1AfterDispatch = await Return.findById(delRet1._id);
    assert(delRet1AfterDispatch.status === "dispatched", "Scenario 4: delRet1 marked status='dispatched'");

    // -------------------------------------------------------------------------
    // SCENARIO 5: Sale & Order Cancellation Voiding Sync
    // -------------------------------------------------------------------------
    console.log("\n>>> Scenario 5: Cancellation Voiding Sync (no ghost returns in warehouse queues) <<<");
    const saleRes = createMockRes();
    await createSale(
      {
        user: rep,
        body: {
          customerId: customer._id,
          items: [{ productId: prodB._id, quantity: 5, sellingPrice: 150 }],
          returns: [
            {
              productId: prodB._id,
              itemCode: prodB.itemCode,
              itemName: prodB.displayName,
              quantity: 1,
              returnPrice: 150,
              condition: "damaged",
              reason: "Damaged item on direct POS sale"
            }
          ],
          paymentMethod: "cash",
          paidAmount: 600
        }
      },
      saleRes
    );

    assert(saleRes.statusCode === 201, "Scenario 5: Direct POS sale with return created (201)", `got ${saleRes.statusCode}: ${JSON.stringify(saleRes.data)}`);
    const directSale = saleRes.data;
    createdIds.sales.push(directSale._id);

    const directSaleReturns = await Return.find({ saleId: directSale._id });
    directSaleReturns.forEach((r) => createdIds.returns.push(r._id));
    assert(directSaleReturns.length === 1, "Scenario 5: Return doc created for direct POS sale");
    const directSaleRetId = directSaleReturns[0]._id.toString();

    // Cancel the sale before inspection
    const cancelSaleRes = createMockRes();
    await cancelSale(
      {
        user: manager,
        params: { id: directSale._id.toString() },
        body: { reason: "Customer cancelled invoice immediately" }
      },
      cancelSaleRes
    );
    assert(cancelSaleRes.statusCode === 200, "Scenario 5: Direct POS sale cancelled (200)", `got ${cancelSaleRes.statusCode}: ${JSON.stringify(cancelSaleRes.data)}`);

    const voidedRet = await Return.findById(directSaleRetId);
    assert(voidedRet.collectionStatus === "voided", "Scenario 5: Linked uninspected Return doc marked collectionStatus='voided'");

    // Confirm voided return is excluded from pending-inspection, pending dispatch, and active-trip
    const pendInspRes = createMockRes();
    await getPendingInspectionReturns({ user: manager, query: {} }, pendInspRes);
    assert(
      !pendInspRes.data.some((r) => r._id.toString() === directSaleRetId),
      "Scenario 5: Voided return excluded from GET /api/returns/pending-inspection"
    );

    const pendDispAfterCancel = createMockRes();
    await getPendingReturns({ user: manager, query: {} }, pendDispAfterCancel);
    assert(
      !pendDispAfterCancel.data.some((it) => it.returnId.toString() === directSaleRetId),
      "Scenario 5: Voided return excluded from GET /api/returns/pending"
    );

    const activeTripAfterCancel = createMockRes();
    await getActiveTripReturns({ user: rep, query: {} }, activeTripAfterCancel);
    assert(
      !activeTripAfterCancel.data.returns.some((r) => r._id.toString() === directSaleRetId),
      "Scenario 5: Voided return excluded from GET /api/returns/active-trip"
    );

    // Also verify cancelling a pending order with a proposed return voids order.returns[]
    const bookRes3 = createMockRes();
    await createOrder(
      {
        user: rep,
        body: {
          customerId: customer._id,
          items: [{ productId: prodB._id, quantity: 4, sellingPrice: 150 }],
          returns: [
            {
              productId: prodB._id,
              itemCode: prodB.itemCode,
              itemName: prodB.displayName,
              quantity: 1,
              returnPrice: 150,
              condition: "resellable",
              collectionStatus: "proposed",
              collectionConfirmed: false
            }
          ],
          paymentMethod: "cash",
          paidAmount: 450
        }
      },
      bookRes3
    );
    assert(bookRes3.statusCode === 201, "Scenario 5: Order 3 with proposed return booked (201)");
    const order3 = bookRes3.data;
    createdIds.orders.push(order3._id);

    const cancelOrderRes = createMockRes();
    await cancelOrder(
      {
        user: manager,
        params: { id: order3._id.toString() },
        body: { reason: "Order cancelled prior to delivery" }
      },
      cancelOrderRes
    );
    assert(cancelOrderRes.statusCode === 200, "Scenario 5: Pending order with proposed return cancelled (200)");
    const order3AfterCancel = await Order.findById(order3._id);
    assert(
      order3AfterCancel.returns[0].collectionStatus === "voided" &&
        order3AfterCancel.returnItems[0].collectionStatus === "voided",
      "Scenario 5: Proposed return on cancelled order marked collectionStatus='voided'"
    );

    console.log("\n===============================================================================");
    console.log(`   END-TO-END RETURNS LIFECYCLE TEST PASSED: ${passedCount} passed, ${failedCount} failed`);
    console.log("===============================================================================\n");
  } finally {
    // Cleanup all test documents
    if (createdIds.supplierReturns.length) await SupplierReturn.deleteMany({ _id: { $in: createdIds.supplierReturns } });
    if (createdIds.returns.length) await Return.deleteMany({ _id: { $in: createdIds.returns } });
    if (createdIds.sales.length) await Sale.deleteMany({ _id: { $in: createdIds.sales } });
    if (createdIds.orders.length) await Order.deleteMany({ _id: { $in: createdIds.orders } });
    if (createdIds.trips.length) await TripSession.deleteMany({ _id: { $in: createdIds.trips } });
    if (createdIds.batches.length) await StockBatch.deleteMany({ _id: { $in: createdIds.batches } });
    if (createdIds.products.length) await Product.deleteMany({ _id: { $in: createdIds.products } });
    if (createdIds.categories.length) await Category.deleteMany({ _id: { $in: createdIds.categories } });
    if (createdIds.customers.length) await Customer.deleteMany({ _id: { $in: createdIds.customers } });
    if (createdIds.users.length) await User.deleteMany({ _id: { $in: createdIds.users } });
    await mongoose.disconnect();
  }
}

runEndToEndReturnsLifecycleTest()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("\nFATAL TEST ERROR:", err);
    process.exit(1);
  });
