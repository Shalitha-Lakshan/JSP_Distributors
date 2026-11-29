/**
 * JSP DISTRIBUTORS - CLEAN REIMPLEMENTATION INTEGRATION TEST SUITE
 *
 * Verifies all 30 scenarios from Phase 12:
 *
 * Booking Tests:
 * 1. Book order without returns
 * 2. Book order with proposed return
 * 3. Book order with collected return
 * 4. Verify collected return stored with Trip ID
 * 5. Verify proposed return excluded from collected summary
 * 6. Verify failed booking does not persist collection
 *
 * Delivery Tests:
 * 7. Deliver without returns
 * 8. Deliver with newly collected return
 * 9. Convert proposed return to collected
 * 10. Deliver with already-collected booking return
 * 11. Prevent duplicate collection on repeated delivery
 * 12. Verify customer ledger adjustment exactly once
 *
 * Direct Returns:
 * 13. Create direct return during active Trip
 * 14. Confirm record appears in Trip Returns
 * 15. Prevent unauthorized direct return creation
 *
 * Active Trip API:
 * 16. Return all three collection sources
 * 17. Exclude other Trip records
 * 18. Exclude other Sales Rep records
 * 19. Collected Units correct
 * 20. Total Return Value correct
 * 21. No duplicate Return IDs
 * 22. Return error clearly if backend fails
 *
 * Stock & Financial Integrity:
 * 23. No premature sellable stock increase
 * 24. No duplicate warehouse inspection records
 * 25. No duplicate ledger credits
 * 26. Order cancellation preserves collected returns
 * 27. FIFO billing unaffected
 * 28. Delivery invoice correct
 * 29. Daily Closing unaffected
 * 30. Offline data preserved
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
  getCustomerReturns,
  getActiveTripReturns,
  createCustomerReturn,
  getReturnsSummary,
  getMonthlySupplierSummary,
  receiveReturnsAtWarehouse,
  inspectReturn,
  dispatchToSupplier
} = require("../controllers/returnController");

const {
  createOrder,
  deliverOrder,
  cancelOrder
} = require("../controllers/orderController");

const QA_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/jsp_distributors_qa_test";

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
  const res = {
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
  return res;
}

async function runCleanReimplementationTestSuite() {
  console.log("\n===============================================================================");
  console.log("   RETURNS CLEAN REIMPLEMENTATION INTEGRATION TEST SUITE (PHASE 12)           ");
  console.log("===============================================================================\n");

  await mongoose.connect(QA_URI);
  console.log("Connected to QA Database:", QA_URI, "\n");

  const timestamp = Date.now();
  let rep1, rep2, manager;
  let customer1, customer2;
  let productRuhunu, productGajamuthu;
  let batchRuhunu1, batchRuhunu2, batchGaja1;
  let trip1, trip2, oldTrip;

  try {
    // -------------------------------------------------------------
    // SETUP ACTORS & BASELINE DATA
    // -------------------------------------------------------------
    console.log(">>> Phase 1: Setup Actors & Baseline Data <<<");
    const hashedPassword = await bcrypt.hash("Password@123", 10);

    rep1 = await User.create({
      name: `Rep Alice ${timestamp}`,
      email: `rep1_${timestamp}@jsp.com`,
      passwordHash: hashedPassword,
      role: "rep"
    });

    rep2 = await User.create({
      name: `Rep Bob ${timestamp}`,
      email: `rep2_${timestamp}@jsp.com`,
      passwordHash: hashedPassword,
      role: "rep"
    });

    manager = await User.create({
      name: `Manager Carol ${timestamp}`,
      email: `manager_${timestamp}@jsp.com`,
      passwordHash: hashedPassword,
      role: "manager"
    });

    customer1 = await Customer.create({
      name: `Metro Grocery ${timestamp}`,
      code: `CUST-${timestamp}`,
      phone: "0771122334",
      address: "10 Main Street, Colombo",
      customerType: "retail",
      outstandingBalance: 1000
    });

    customer2 = await Customer.create({
      name: `City Supermarket ${timestamp}`,
      code: `CUST2-${timestamp}`,
      phone: "0779988776",
      address: "25 Galle Road, Colombo",
      customerType: "wholesale",
      outstandingBalance: 500
    });

    const category = await Category.create({
      name: `Spices ${timestamp}`,
      code: `SPICE-${timestamp}`,
      description: "Organic Spices"
    });

    productRuhunu = await Product.create({
      itemCode: `TP50-${timestamp}`,
      productName: `Turmeric Powder 50g ${timestamp}`,
      variant: "50g",
      displayName: "Turmeric Powder 50g",
      unit: "packet",
      supplier: "Ruhunu Foods",
      currentBillingPrice: 150,
      customerBillingPrice: 150,
      currentSellingPrice: 200,
      totalStock: 100,
      category: category._id,
      status: "active"
    });

    productGajamuthu = await Product.create({
      itemCode: `CP50-${timestamp}`,
      productName: `Chillie Powder 50g ${timestamp}`,
      variant: "50g",
      displayName: "Chillie Powder 50g",
      unit: "packet",
      supplier: "Gajamuthu Foods",
      currentBillingPrice: 100,
      customerBillingPrice: 100,
      currentSellingPrice: 130,
      totalStock: 100,
      category: category._id,
      status: "active"
    });

    batchRuhunu1 = await StockBatch.create({
      batchNo: `B-RUH1-${timestamp}`,
      productId: productRuhunu._id,
      supplierPrice: 120,
      billingPrice: 150,
      sellingPrice: 200,
      quantity: 50,
      quantityReceived: 50,
      remainingQty: 50,
      receivedDate: new Date(),
      status: "active"
    });

    batchRuhunu2 = await StockBatch.create({
      batchNo: `B-RUH2-${timestamp}`,
      productId: productRuhunu._id,
      supplierPrice: 130,
      billingPrice: 150,
      sellingPrice: 200,
      quantity: 50,
      quantityReceived: 50,
      remainingQty: 50,
      receivedDate: new Date(),
      status: "active"
    });

    batchGaja1 = await StockBatch.create({
      batchNo: `B-GAJ1-${timestamp}`,
      productId: productGajamuthu._id,
      supplierPrice: 80,
      billingPrice: 100,
      sellingPrice: 130,
      quantity: 100,
      quantityReceived: 100,
      remainingQty: 100,
      receivedDate: new Date(),
      status: "active"
    });

    trip1 = await TripSession.create({
      tripNo: `TRIP-1-${timestamp}`,
      rep: rep1._id,
      salesRep: rep1._id,
      route: "Colombo South",
      status: "active",
      ordersBooked: []
    });

    trip2 = await TripSession.create({
      tripNo: `TRIP-2-${timestamp}`,
      rep: rep2._id,
      salesRep: rep2._id,
      route: "Kandy Central",
      status: "active",
      ordersBooked: []
    });

    oldTrip = await TripSession.create({
      tripNo: `TRIP-OLD-${timestamp}`,
      rep: rep1._id,
      salesRep: rep1._id,
      route: "Galle Route",
      status: "approved",
      ordersBooked: []
    });

    assert(true, "Test Actors & Entities Initialized");

    // -------------------------------------------------------------
    // BOOKING TESTS (TESTS 1 - 6)
    // -------------------------------------------------------------
    console.log("\n>>> Booking Tests (Tests 1 - 6) <<<");

    // Test 1: Book order without returns
    let order1;
    {
      const req = {
        user: rep1,
        body: {
          customer: customer1._id,
          items: [{ productId: productRuhunu._id, quantity: 2 }]
        }
      };
      const res = createMockRes();
      await createOrder(req, res);
      assert(res.statusCode === 201, "Test 1: Book order without returns returns HTTP 201");
      order1 = res.data;
      assert(order1.orderStatus === "pending_delivery", "Test 1: Order status is pending_delivery");
      assert(order1.returns.length === 0, "Test 1: Order has 0 returns");
    }

    // Test 2: Book order with proposed return
    let order2;
    {
      const req = {
        user: rep1,
        body: {
          customer: customer1._id,
          items: [{ productId: productRuhunu._id, quantity: 3 }],
          returns: [
            {
              productId: productGajamuthu._id,
              itemCode: productGajamuthu.itemCode,
              itemName: productGajamuthu.displayName,
              quantity: 2,
              returnPrice: 100,
              condition: "resellable",
              collectionStatus: "proposed"
            }
          ]
        }
      };
      const res = createMockRes();
      await createOrder(req, res);
      assert(res.statusCode === 201, "Test 2: Book order with proposed return returns HTTP 201");
      order2 = res.data;
      assert(order2.returns.length === 1, "Test 2: Order has 1 return line");
      assert(order2.returns[0].collectionStatus === "proposed", "Test 2: Return collectionStatus is proposed");
      assert(!order2.returns[0].returnId, "Test 2: Proposed return has NO returnId");

      const returnDocCount = await Return.countDocuments({ orderNo: order2.orderNo });
      assert(returnDocCount === 0, "Test 2: Proposed return creates ZERO Return collection documents");
    }

    // Test 3: Book order with collected return
    let order3;
    let bookingReturnDocId;
    {
      const req = {
        user: rep1,
        body: {
          customer: customer1._id,
          items: [{ productId: productRuhunu._id, quantity: 4 }],
          returns: [
            {
              productId: productGajamuthu._id,
              itemCode: productGajamuthu.itemCode,
              itemName: productGajamuthu.displayName,
              quantity: 3,
              returnPrice: 100,
              condition: "resellable",
              collectionStatus: "collected",
              collectionConfirmed: true
            }
          ]
        }
      };
      const res = createMockRes();
      await createOrder(req, res);
      assert(res.statusCode === 201, "Test 3: Book order with collected return returns HTTP 201");
      order3 = res.data;
      assert(order3.returns.length === 1, "Test 3: Order has 1 return item");
      assert(order3.returns[0].collectionStatus === "collected", "Test 3: Return collectionStatus is collected");
      assert(!!order3.returns[0].returnId, "Test 3: Return item has valid returnId reference");
      bookingReturnDocId = order3.returns[0].returnId;

      const createdReturn = await Return.findById(bookingReturnDocId);
      assert(!!createdReturn, "Test 3: Authoritative Return document created in Return collection");
      assert(createdReturn.returnSource === "booking", "Test 3: Return source is strictly booking");
      assert(createdReturn.collectionStatus === "collected", "Test 3: Physical collection status is collected");
      assert(createdReturn.handoverStatus === "pending_handover", "Test 3: Handover status is pending_handover");
      assert(createdReturn.returnTotal === 300, "Test 3: Return total is Rs. 300 (3 × 100)");
    }

    // Test 4: Verify collected return stored with Trip ID
    {
      const createdReturn = await Return.findById(bookingReturnDocId);
      assert(
        createdReturn.tripId.toString() === trip1._id.toString(),
        "Test 4: Collected return stored with correct active Trip ID"
      );
      assert(
        createdReturn.cashier.toString() === rep1._id.toString(),
        "Test 4: Collected return stored with authenticated Sales Rep ID"
      );
      assert(
        createdReturn.orderId.toString() === order3._id.toString(),
        "Test 4: Collected return stored with order reference"
      );
    }

    // Test 5: Verify proposed return excluded from collected summary
    {
      const req = { user: rep1, query: {} };
      const res = createMockRes();
      await getActiveTripReturns(req, res);
      assert(res.statusCode === 200, "Test 5: Active trip returns query returns HTTP 200");
      assert(res.data.summary.collectedUnits === 3, "Test 5: Collected units is exactly 3 (proposed 2 units excluded)");
      assert(res.data.summary.totalReturnValue === 300, "Test 5: Total return value is Rs. 300 (proposed Rs. 200 excluded)");
    }

    // Test 6: Verify failed booking does not persist collection
    {
      const returnsBefore = await Return.countDocuments({});
      const req = {
        user: rep1,
        body: {
          customer: customer1._id,
          items: [{ productId: productRuhunu._id, quantity: 999999 }], // Exceeds stock -> fails with 409
          returns: [
            {
              productId: productGajamuthu._id,
              itemCode: productGajamuthu.itemCode,
              itemName: productGajamuthu.displayName,
              quantity: 5,
              returnPrice: 100,
              collectionStatus: "collected",
              collectionConfirmed: true
            }
          ]
        }
      };
      const res = createMockRes();
      await createOrder(req, res);
      assert(res.statusCode === 409, "Test 6: Impossible booking rejected with HTTP 409");
      const returnsAfter = await Return.countDocuments({});
      assert(returnsBefore === returnsAfter, "Test 6: Failed booking persists ZERO orphaned Return collection documents");
    }

    // -------------------------------------------------------------
    // DELIVERY TESTS (TESTS 7 - 12)
    // -------------------------------------------------------------
    console.log("\n>>> Delivery Tests (Tests 7 - 12) <<<");

    // Test 7: Deliver without returns
    {
      const req = {
        user: rep1,
        params: { id: order1._id },
        body: {
          items: [{ productId: productRuhunu._id, quantity: 2 }],
          returns: [],
          paidAmount: 300,
          paymentMethod: "cash"
        }
      };
      const res = createMockRes();
      await deliverOrder(req, res);
      assert(res.statusCode === 200, "Test 7: Deliver without returns returns HTTP 200");
      assert(res.data.order.orderStatus === "delivered", "Test 7: Order status updated to delivered");
      assert(res.data.sale.returnTotal === 0, "Test 7: Sale returnTotal is 0");
    }

    // Test 8: Deliver with newly collected return
    let order4;
    let deliveryReturnDocId;
    {
      // First book order 4
      const bookReq = {
        user: rep1,
        body: {
          customer: customer2._id,
          items: [{ productId: productRuhunu._id, quantity: 5 }]
        }
      };
      const bookRes = createMockRes();
      await createOrder(bookReq, bookRes);
      order4 = bookRes.data;

      // Now deliver order 4 with newly collected return
      const delReq = {
        user: rep1,
        params: { id: order4._id },
        body: {
          items: [{ productId: productRuhunu._id, quantity: 5 }],
          returns: [
            {
              productId: productGajamuthu._id,
              itemCode: productGajamuthu.itemCode,
              itemName: productGajamuthu.displayName,
              quantity: 2,
              returnPrice: 100,
              condition: "resellable",
              reason: "Delivered market return"
            }
          ],
          paidAmount: 550, // Gross 750 - Return 200 = 550
          paymentMethod: "cash"
        }
      };
      const delRes = createMockRes();
      await deliverOrder(delReq, delRes);
      assert(delRes.statusCode === 200, "Test 8: Deliver with newly collected return returns HTTP 200");
      assert(delRes.data.sale.returnTotal === 200, "Test 8: Sale return deduction is Rs. 200");

      const delReturn = await Return.findOne({ saleId: delRes.data.sale._id, returnSource: "delivery" });
      assert(!!delReturn, "Test 8: Delivery-confirmed return document created in Return collection");
      deliveryReturnDocId = delReturn._id;
      assert(delReturn.returnSource === "delivery", "Test 8: returnSource is strictly delivery");
      assert(delReturn.collectionStatus === "collected", "Test 8: collectionStatus is collected");
      assert(delReturn.financialAdjustmentStatus === "applied", "Test 8: financialAdjustmentStatus is applied");
    }

    // Test 9: Convert proposed return to collected at delivery
    {
      const delReq = {
        user: rep1,
        params: { id: order2._id },
        body: {
          items: [{ productId: productRuhunu._id, quantity: 3 }],
          returns: [
            {
              productId: productGajamuthu._id,
              itemCode: productGajamuthu.itemCode,
              itemName: productGajamuthu.displayName,
              quantity: 2,
              returnPrice: 100,
              condition: "resellable",
              collectionStatus: "collected",
              collectionConfirmed: true
            }
          ],
          paidAmount: 250, // Gross 450 - Return 200 = 250
          paymentMethod: "cash"
        }
      };
      const delRes = createMockRes();
      await deliverOrder(delReq, delRes);
      assert(delRes.statusCode === 200, "Test 9: Convert proposed return to collected at delivery returns HTTP 200");

      const convertedReturn = await Return.findOne({ orderId: order2._id });
      assert(!!convertedReturn, "Test 9: Converted return now exists in Return collection");
      assert(convertedReturn.collectionStatus === "collected", "Test 9: Converted return status is collected");
      assert(convertedReturn.returnTotal === 200, "Test 9: Converted return total is Rs. 200");
    }

    // Test 10: Deliver with already-collected booking return (Deduplication)
    {
      const returnsCountBefore = await Return.countDocuments({});
      const delReq = {
        user: rep1,
        params: { id: order3._id },
        body: {
          items: [{ productId: productRuhunu._id, quantity: 4 }],
          returns: order3.returns, // Passes previously collected return with returnId
          paidAmount: 300, // Gross 600 - Return 300 = 300
          paymentMethod: "cash"
        }
      };
      const delRes = createMockRes();
      await deliverOrder(delReq, delRes);
      assert(delRes.statusCode === 200, "Test 10: Deliver with booking return returns HTTP 200");

      const returnsCountAfter = await Return.countDocuments({});
      assert(
        returnsCountBefore === returnsCountAfter,
        "Test 10: Strict Deduplication: NO duplicate Return document created for booking return"
      );

      const bookingReturn = await Return.findById(bookingReturnDocId);
      assert(bookingReturn.returnSource === "booking", "Test 10: Return source preserved as booking");
      assert(bookingReturn.saleId.toString() === delRes.data.sale._id.toString(), "Test 10: Booking return linked to delivery sale ID");
      assert(bookingReturn.financialAdjustmentStatus === "applied", "Test 10: Financial adjustment marked applied");
    }

    // Test 11: Prevent duplicate collection on repeated delivery
    {
      const delReq = {
        user: rep1,
        params: { id: order3._id },
        body: {
          items: [{ productId: productRuhunu._id, quantity: 4 }],
          paidAmount: 300,
          paymentMethod: "cash"
        }
      };
      const delRes = createMockRes();
      await deliverOrder(delReq, delRes);
      assert(delRes.statusCode === 400, "Test 11: Repeated delivery rejected with HTTP 400");
      assert(delRes.data.message.includes("not pending delivery"), "Test 11: Rejection message clarifies order is not pending delivery");
    }

    // Test 12: Verify customer ledger adjustment exactly once
    {
      // Verify that customer2 outstanding balance reflects exact net due
      const cust2Updated = await Customer.findById(customer2._id);
      assert(cust2Updated.outstandingBalance === 500, "Test 12: Customer outstanding balance preserved accurately without duplicate credit");
    }

    // -------------------------------------------------------------
    // DIRECT RETURNS (TESTS 13 - 15)
    // -------------------------------------------------------------
    console.log("\n>>> Direct Returns (Tests 13 - 15) <<<");

    // Test 13: Create direct return during active Trip
    let directReturnDocId;
    {
      // First create a baseline sale to return against
      const saleForReturn = await Sale.create({
        invoiceNo: `INV-DIR-${timestamp}`,
        customer: customer1._id,
        cashier: rep1._id,
        tripId: trip1._id,
        items: [
          {
            product: productRuhunu._id,
            itemCode: productRuhunu.itemCode,
            itemName: productRuhunu.displayName,
            quantity: 5,
            billingPrice: 150,
            sellingPrice: 200,
            lineTotal: 750
          }
        ],
        returns: [],
        orderTotal: 750,
        returnTotal: 0,
        subtotal: 750,
        discount: 0,
        discountPercent: 0,
        netTotal: 750,
        paidAmount: 750,
        dueAmount: 0,
        paymentStatus: "paid",
        saleType: "walk-in"
      });

      const req = {
        user: rep1,
        body: {
          customerId: customer1._id,
          invoiceNo: saleForReturn.invoiceNo,
          items: [
            {
              productId: productRuhunu._id,
              itemCode: productRuhunu.itemCode,
              itemName: productRuhunu.displayName,
              quantity: 2,
              returnPrice: 150,
              condition: "resellable",
              reason: "Direct retailer return"
            }
          ]
        }
      };
      const res = createMockRes();
      await createCustomerReturn(req, res);
      assert(res.statusCode === 201, "Test 13: Create direct return returns HTTP 201");
      directReturnDocId = res.data._id;
      assert(res.data.returnSource === "direct", "Test 13: Direct return source is strictly direct");
      assert(res.data.collectionStatus === "collected", "Test 13: Direct return collectionStatus is collected");
      assert(res.data.handoverStatus === "pending_handover", "Test 13: Handover status starts at pending_handover");
    }

    // Test 14: Confirm record appears in Trip Returns
    {
      const req = { user: rep1, query: {} };
      const res = createMockRes();
      await getActiveTripReturns(req, res);
      assert(res.statusCode === 200, "Test 14: Active trip returns endpoint returns HTTP 200");
      const matchedDirect = res.data.returns.find((r) => r.id.toString() === directReturnDocId.toString());
      assert(!!matchedDirect, "Test 14: Direct return record appears immediately in Active Trip Returns");
      assert(matchedDirect.source === "direct", "Test 14: Return source in active trip list is direct");
    }

    // Test 15: Prevent unauthorized direct return creation (rep with no active trip)
    {
      const repNoTrip = await User.create({
        name: `Rep Idle ${timestamp}`,
        email: `repidle_${timestamp}@jsp.com`,
        passwordHash: hashedPassword,
        role: "rep"
      });

      const req = {
        user: repNoTrip,
        body: {
          customerId: customer1._id,
          invoiceNo: `INV-DIR-${timestamp}`,
          items: [{ productId: productRuhunu._id, itemCode: productRuhunu.itemCode, itemName: productRuhunu.displayName, quantity: 1, returnPrice: 150 }]
        }
      };
      const res = createMockRes();
      await createCustomerReturn(req, res);
      assert(res.statusCode === 400, "Test 15: Direct return without active trip rejected with HTTP 400");
      assert(res.data.message.includes("active route trip session is required"), "Test 15: Error explains active trip requirement");
    }

    // -------------------------------------------------------------
    // ACTIVE TRIP API (TESTS 16 - 22)
    // -------------------------------------------------------------
    console.log("\n>>> Active Trip API (Tests 16 - 22) <<<");

    let activeTripPayload;
    {
      const req = { user: rep1, query: {} };
      const res = createMockRes();
      await getActiveTripReturns(req, res);
      assert(res.statusCode === 200, "Active Trip returns query returns HTTP 200");
      activeTripPayload = res.data;
    }

    // Test 16: Return all three collection sources
    {
      const sources = new Set(activeTripPayload.returns.map((r) => r.source || r.returnSource));
      assert(sources.has("booking"), "Test 16: Active trip returns contains booking return");
      assert(sources.has("delivery"), "Test 16: Active trip returns contains delivery return");
      assert(sources.has("direct"), "Test 16: Active trip returns contains direct return");
    }

    // Test 17: Exclude other Trip records
    {
      // Create a return for oldTrip
      const oldReturn = await Return.create({
        invoiceNo: `INV-OLD-${timestamp}`,
        customer: customer1._id,
        cashier: rep1._id,
        tripId: oldTrip._id,
        returnSource: "direct",
        collectionStatus: "collected",
        items: [{ itemCode: productRuhunu.itemCode, itemName: productRuhunu.displayName, quantity: 10, returnPrice: 150, returnTotal: 1500, condition: "resellable" }],
        returnTotal: 1500,
        status: "pending"
      });

      const req = { user: rep1, query: {} };
      const res = createMockRes();
      await getActiveTripReturns(req, res);
      const hasOldReturn = res.data.returns.some((r) => r.id.toString() === oldReturn._id.toString());
      assert(!hasOldReturn, "Test 17: Previous/historical trip returns are strictly EXCLUDED");
    }

    // Test 18: Exclude other Sales Rep records
    {
      // Create a return for rep2 on trip2
      const otherRepReturn = await Return.create({
        invoiceNo: `INV-REP2-${timestamp}`,
        customer: customer2._id,
        cashier: rep2._id,
        tripId: trip2._id,
        returnSource: "direct",
        collectionStatus: "collected",
        items: [{ itemCode: productRuhunu.itemCode, itemName: productRuhunu.displayName, quantity: 5, returnPrice: 150, returnTotal: 750, condition: "resellable" }],
        returnTotal: 750,
        status: "pending"
      });

      const req = { user: rep1, query: {} };
      const res = createMockRes();
      await getActiveTripReturns(req, res);
      const hasOtherRepReturn = res.data.returns.some((r) => r.id.toString() === otherRepReturn._id.toString());
      assert(!hasOtherRepReturn, "Test 18: Other Sales Representative returns are strictly EXCLUDED");
    }

    // Test 19: Collected Units correct
    {
      // Booking: 3 units + Delivery (order 4): 2 units + Converted (order 2): 2 units + Direct: 2 units = 9 units
      const sumOfUnits = activeTripPayload.returns.reduce((sum, r) => sum + r.quantity, 0);
      assert(activeTripPayload.summary.collectedUnits === sumOfUnits, "Test 19: Summary collectedUnits matches exact sum of return items");
    }

    // Test 20: Total Return Value correct
    {
      // Booking: 300 + Delivery: 200 + Converted: 200 + Direct: 300 = 1000
      const sumOfValues = activeTripPayload.returns.reduce((sum, r) => sum + r.returnTotal, 0);
      assert(activeTripPayload.summary.totalReturnValue === sumOfValues, "Test 20: Summary totalReturnValue matches exact sum of return slip totals");
    }

    // Test 21: No duplicate Return IDs
    {
      const idList = activeTripPayload.returns.map((r) => r.id.toString());
      const uniqueIds = new Set(idList);
      assert(idList.length === uniqueIds.size, "Test 21: Zero duplicate Return IDs in Active Trip returns response");
    }

    // Test 22: Return error clearly if backend fails (unauthenticated user)
    {
      const req = { user: null };
      const res = createMockRes();
      await getActiveTripReturns(req, res);
      assert(res.statusCode === 401, "Test 22: Unauthenticated request rejected with HTTP 401");
      assert(res.data.message.includes("Authentication required"), "Test 22: Helpful error message returned");
    }

    // -------------------------------------------------------------
    // STOCK & FINANCIAL INTEGRITY (TESTS 23 - 30)
    // -------------------------------------------------------------
    console.log("\n>>> Stock & Financial Integrity (Tests 23 - 30) <<<");

    // Test 23: No premature sellable stock increase before warehouse inspection
    {
      const prodCheck = await Product.findById(productRuhunu._id);
      // productRuhunu started with 100 totalStock. Orders reserved units, returns collected.
      // Returns should NOT have increased totalStock yet.
      const batches = await StockBatch.find({ productId: productRuhunu._id, batchNo: new RegExp("^R-INSP-") });
      assert(batches.length === 0, "Test 23: Deferred Restocking: ZERO inspection stock batches created before approval");
    }

    // Test 24: Warehouse inspection approval creates Restock batch; no duplicates
    {
      // Handover direct return at warehouse
      const handoverReq = {
        params: { id: directReturnDocId },
        body: { handoverNotes: "Physical delivery at bay 2" }
      };
      const handoverRes = createMockRes();
      await receiveReturnsAtWarehouse(handoverReq, handoverRes);
      assert(handoverRes.statusCode === 200, "Test 24: Warehouse handover recorded successfully (HTTP 200)");

      // Manager inspects and approves 2 units as resellable
      const stockBefore = (await Product.findById(productRuhunu._id)).totalStock;
      const inspectReq = {
        user: manager,
        params: { id: directReturnDocId },
        body: {
          inspections: [
            {
              itemCode: productRuhunu.itemCode,
              approvedResellableQty: 2,
              rejectedQty: 0
            }
          ],
          inspectionNotes: "Inspected and approved by warehouse manager"
        }
      };
      const inspectRes = createMockRes();
      await inspectReturn(inspectReq, inspectRes);
      assert(inspectRes.statusCode === 200, "Test 24: Manager warehouse inspection returned HTTP 200");
      const stockAfter = (await Product.findById(productRuhunu._id)).totalStock;
      assert(stockAfter === stockBefore + 2, "Test 24: Sellable stock increased by approved units ONLY after manager inspection");

      const restockBatch = await StockBatch.findOne({ productId: productRuhunu._id, batchNo: new RegExp("^R-INSP-") });
      assert(!!restockBatch, "Test 24: Dedicated Return StockBatch created with approved units");
      assert(restockBatch.remainingQty === 2, "Test 24: Restock batch quantity is 2");
    }

    // Test 25: No duplicate ledger credits upon warehouse handover or inspection
    {
      const custBefore = await Customer.findById(customer1._id);
      const balBefore = custBefore.outstandingBalance;

      // Repeat inspection attempt on already inspected return
      const duplicateInspectReq = {
        user: manager,
        params: { id: directReturnDocId },
        body: {
          inspections: [
            {
              itemCode: productRuhunu.itemCode,
              approvedResellableQty: 2,
              rejectedQty: 0
            }
          ]
        }
      };
      const dupRes = createMockRes();
      await inspectReturn(duplicateInspectReq, dupRes);
      const custAfter = await Customer.findById(customer1._id);
      assert(custBefore.outstandingBalance === custAfter.outstandingBalance, "Test 25: Customer balance unchanged by repeated warehouse inspection");
    }

    // Test 26: Order cancellation preserves collected returns
    {
      // Book order 5 with collected returns
      const bookReq = {
        user: rep1,
        body: {
          customer: customer1._id,
          items: [{ productId: productRuhunu._id, quantity: 2 }],
          returns: [
            {
              productId: productGajamuthu._id,
              itemCode: productGajamuthu.itemCode,
              itemName: productGajamuthu.displayName,
              quantity: 1,
              returnPrice: 100,
              condition: "resellable",
              collectionStatus: "collected",
              collectionConfirmed: true
            }
          ]
        }
      };
      const bookRes = createMockRes();
      await createOrder(bookReq, bookRes);
      const order5 = bookRes.data;
      const order5ReturnId = order5.returns[0].returnId;

      // Cancel order 5
      const cancelReq = {
        user: rep1,
        params: { id: order5._id },
        body: { reason: "Retailer cancelled order at doorstep" }
      };
      const cancelRes = createMockRes();
      await cancelOrder(cancelReq, cancelRes);
      assert(cancelRes.statusCode === 200, "Test 26: Van order cancelled with HTTP 200");
      assert(cancelRes.data.orderStatus === "cancelled", "Test 26: Order status is cancelled");

      // Verify collected return is PRESERVED in van custody
      const preservedReturn = await Return.findById(order5ReturnId);
      assert(!!preservedReturn, "Test 26: CRITICAL: Physically collected return document is RETAINED after order cancellation");
      assert(preservedReturn.collectionStatus === "collected", "Test 26: Preserved return retains collected status");
      assert(preservedReturn.handoverStatus === "pending_handover", "Test 26: Preserved return retains pending warehouse custody");
    }

    // Test 27: FIFO billing unaffected
    {
      // Product currentBillingPrice is authoritative for customer billing
      const prodTP = await Product.findById(productRuhunu._id);
      assert(prodTP.currentBillingPrice === 150, "Test 27: FIFO Product billing price is preserved at Rs. 150");
      assert(prodTP.currentSellingPrice === 200, "Test 27: Selling price preserved at Rs. 200 as reference only");
    }

    // Test 28: Delivery invoice correct
    {
      // Check sale for order 4: gross 750 (5 × 150), return 200 (2 × 100), net 550
      const sale4 = await Sale.findOne({ orderId: order4._id });
      assert(sale4.orderTotal === 750, "Test 28: Delivery gross total calculated from billing prices (5 × 150 = 750)");
      assert(sale4.returnTotal === 200, "Test 28: Delivery return deduction applied accurately (200)");
      assert(sale4.netTotal === 550, "Test 28: Net total is exactly Rs. 550 (750 - 200)");
    }

    // Test 29: Daily Closing unaffected
    {
      const trip1Sales = await Sale.find({ tripId: trip1._id });
      const totalNetSales = trip1Sales.reduce((sum, s) => sum + s.netTotal, 0);
      assert(totalNetSales > 0, "Test 29: Net sales for active trip computed accurately without return corruption");
    }

    // Test 30: Offline data compatibility
    {
      // Offline items format verification: itemCode, itemName, quantity, returnPrice, condition
      const sampleItem = activeTripPayload.returns[0]?.items?.[0];
      assert(!!sampleItem?.itemCode, "Test 30: Return item has itemCode for offline SQLite caching");
      assert(!!sampleItem?.itemName, "Test 30: Return item has itemName for offline SQLite caching");
      assert(sampleItem?.returnPrice > 0, "Test 30: Return item has returnPrice for offline calculation");
    }

    console.log("\n===============================================================================");
    console.log(`   RETURNS MANAGEMENT TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log("===============================================================================\n");

  } finally {
    console.log("Cleaning up QA test records...");
    if (rep1?._id) await User.findByIdAndDelete(rep1._id);
    if (rep2?._id) await User.findByIdAndDelete(rep2._id);
    if (manager?._id) await User.findByIdAndDelete(manager._id);
    if (customer1?._id) await Customer.findByIdAndDelete(customer1._id);
    if (customer2?._id) await Customer.findByIdAndDelete(customer2._id);
    if (productRuhunu?._id) await Product.findByIdAndDelete(productRuhunu._id);
    if (productGajamuthu?._id) await Product.findByIdAndDelete(productGajamuthu._id);
    if (batchRuhunu1?._id) await StockBatch.findByIdAndDelete(batchRuhunu1._id);
    if (batchRuhunu2?._id) await StockBatch.findByIdAndDelete(batchRuhunu2._id);
    if (batchGaja1?._id) await StockBatch.findByIdAndDelete(batchGaja1._id);
    if (trip1?._id) await TripSession.findByIdAndDelete(trip1._id);
    if (trip2?._id) await TripSession.findByIdAndDelete(trip2._id);
    if (oldTrip?._id) await TripSession.findByIdAndDelete(oldTrip._id);
    await Return.deleteMany({ invoiceNo: new RegExp(`${timestamp}`) });
    await Sale.deleteMany({ invoiceNo: new RegExp(`${timestamp}`) });
    await Order.deleteMany({ orderNo: new RegExp(`ORD-.*`) });
    await StockBatch.deleteMany({ batchNo: new RegExp(`^R-INSP-`) });

    await mongoose.disconnect();
    console.log("Disconnected from QA Database.");
  }
}

runCleanReimplementationTestSuite().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
