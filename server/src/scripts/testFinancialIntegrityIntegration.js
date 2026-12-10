/**
 * Financial & Inventory Data-Integrity Integration Test Suite
 * JSP Distributors POS
 *
 * Covers:
 * 1. Full Reversal on Sale Cancellation (PATCH /api/sales/:id/cancel)
 *    - Reason validation, multi-batch FIFO stock restoration, customer dueAmount subtraction
 *      (floored at 0), idempotency on repeated calls, linked Order cancellation,
 *      blocking when linked returns are inspected/restocked or dispatched, and voiding uninspected returns.
 * 2. Server-Side Credit Limit Enforcement
 *    - POST /api/orders rejection with available credit message and zero stock mutation
 *    - POST /api/sales rejection for credit/partial sales with zero stock mutation
 *    - Cash fully-paid sale allowed even at credit limit
 *    - Idempotent POST /api/orders retry & POST /api/orders/:id/deliver without double-counting
 *    - Customer with creditLimit === 0 unrestricted
 * 3. Cheque Clearing & Bounce Reversal (PATCH /api/payments/:id/cheque-status)
 *    - RBAC (admin/manager allowed, rep blocked)
 *    - Non-cheque rejection & missing bounce reason rejection
 *    - Marking pending cheque cleared + immutability once cleared
 *    - Marking pending cheque returned -> customer balance restoration, multi-invoice & linked order
 *      dueAmount/paidAmount/paymentStatus re-opening, customer ledger reconciliation
 *    - Immutability once returned (no duplicate reversals)
 */

const mongoose = require("mongoose");
const User = require("../models/User");
const Customer = require("../models/Customer");
const Category = require("../models/Category");
const Product = require("../models/Product");
const StockBatch = require("../models/StockBatch");
const TripSession = require("../models/TripSession");
const Order = require("../models/Order");
const Sale = require("../models/Sale");
const Payment = require("../models/Payment");
const Return = require("../models/Return");
const SupplierReturn = require("../models/SupplierReturn");

const { createSale, cancelSale } = require("../controllers/salesController");
const { createOrder, deliverOrder } = require("../controllers/orderController");
const { receivePayment, updateChequeStatus } = require("../controllers/paymentController");
const { inspectReturn, dispatchToSupplier } = require("../controllers/returnController");
const { getLedger } = require("../controllers/customerController");
const { requireRole } = require("../middleware/auth");

function createMockReq(user, body = {}, params = {}, query = {}) {
  return { user, body, params, query };
}

function createMockRes() {
  return {
    statusCode: 200,
    data: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.data = data;
      return this;
    }
  };
}

let testCount = 0;
let passCount = 0;

function assert(condition, message) {
  testCount++;
  if (!condition) {
    console.error(`  [FAIL] Test ${testCount}: ${message}`);
    throw new Error(`Test failed: ${message}`);
  } else {
    passCount++;
    console.log(`  [PASS] Test ${testCount}: ${message}`);
  }
}

async function runTests() {
  const QA_DB_URI =
    process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/jsp_distributors_qa_test";
  console.log(`\nConnecting to QA Database: ${QA_DB_URI}`);
  await mongoose.connect(QA_DB_URI);
  console.log("Connected to QA Database successfully.\n");

  // Clean only our QA records
  await Promise.all([
    User.deleteMany({ email: { $regex: /@integrity-qa\.com$/ } }),
    Customer.deleteMany({ phone: { $regex: /^077888/ } }),
    Category.deleteMany({ name: { $regex: /^Integrity QA/ } }),
    Product.deleteMany({ itemCode: { $regex: /^INT-/ } }),
    StockBatch.deleteMany({ batchNo: { $regex: /^B-INT-|^R-INSP-.*INT-/ } }),
    TripSession.deleteMany({ tripNo: { $regex: /^TRIP-INT-/ } }),
    Order.deleteMany({ idempotencyKey: { $regex: /^INT-IDEM-/ } }),
    SupplierReturn.deleteMany({ supplierName: "Integrity QA Supplier" })
  ]);

  const cat = await Category.create({ name: "Integrity QA Spices" });

  const adminUser = await User.create({
    name: "Integrity Admin",
    email: "admin@integrity-qa.com",
    role: "admin",
    status: "active",
    approvalStatus: "approved",
    passwordHash: "mock-hash"
  });

  const managerUser = await User.create({
    name: "Integrity Manager",
    email: "manager@integrity-qa.com",
    role: "manager",
    status: "active",
    approvalStatus: "approved",
    passwordHash: "mock-hash"
  });

  const repUser = await User.create({
    name: "Integrity Rep",
    email: "rep@integrity-qa.com",
    role: "rep",
    status: "active",
    approvalStatus: "approved",
    passwordHash: "mock-hash"
  });

  // Clean any prior active trips for repUser so activeTrip lookups hit tripRep
  await TripSession.deleteMany({ rep: repUser._id });

  const tripRep = await TripSession.create({
    tripNo: `TRIP-INT-${Date.now()}`,
    route: "Colombo Integrity Route",
    rep: repUser._id,
    status: "active",
    startTime: new Date()
  });

  // Seed multi-batch product
  const prod = await Product.create({
    itemCode: "INT-P1",
    productName: "Turmeric Powder",
    variant: "100g",
    displayName: "Turmeric Powder 100g",
    supplier: "Ruhunu Foods",
    category: cat._id,
    currentBillingPrice: 100,
    currentSellingPrice: 120,
    totalStock: 100,
    status: "active"
  });

  const batchA = await StockBatch.create({
    productId: prod._id,
    batchNo: "B-INT-01A",
    billingPrice: 100,
    sellingPrice: 120,
    quantity: 40,
    remainingQty: 40,
    receivedDate: new Date("2026-01-01")
  });

  const batchB = await StockBatch.create({
    productId: prod._id,
    batchNo: "B-INT-01B",
    billingPrice: 110,
    sellingPrice: 130,
    quantity: 60,
    remainingQty: 60,
    receivedDate: new Date("2026-01-10")
  });

  // Clean any stale sales/orders/returns/payments for our test customers
  const custCancel = await Customer.create({
    name: "Cancel Test Mart",
    phone: "0778880001",
    customerType: "credit",
    creditLimit: 50000,
    outstandingBalance: 0
  });

  const custCredit = await Customer.create({
    name: "Credit Limit Mart",
    phone: "0778880002",
    customerType: "credit",
    creditLimit: 5000,
    outstandingBalance: 2000
  });

  const custUnlimited = await Customer.create({
    name: "Unlimited Mart",
    phone: "0778880003",
    customerType: "credit",
    creditLimit: 0,
    outstandingBalance: 10000
  });

  const custCheque = await Customer.create({
    name: "Cheque Test Mart",
    phone: "0778880004",
    customerType: "credit",
    creditLimit: 50000,
    outstandingBalance: 0
  });

  console.log("===============================================================================");
  console.log("   SECTION A: FULL REVERSAL ON SALE CANCELLATION (PATCH /api/sales/:id/cancel)");
  console.log("===============================================================================");

  // A1. Create multi-batch partial credit sale (50 units = 40@100 + 10@110 = 5100; paid 1100, due 4000)
  const resSale1 = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custCancel._id,
      items: [{ productId: prod._id.toString(), quantity: 50 }],
      paidAmount: 1100,
      paymentMethod: "cash",
      saleType: "credit"
    }),
    resSale1
  );
  const sale1 = resSale1.data;
  assert(resSale1.statusCode === 201, "Multi-batch partial-credit sale created (HTTP 201)");
  assert(sale1.netTotal === 5100 && sale1.dueAmount === 4000, "Sale1 netTotal=5100, dueAmount=4000");

  assert((await StockBatch.findById(batchA._id)).remainingQty === 0, "Batch A depleted to 0");
  assert((await StockBatch.findById(batchB._id)).remainingQty === 50, "Batch B reduced to 50");
  assert((await Product.findById(prod._id)).totalStock === 50, "Product totalStock reduced to 50");
  assert(
    (await Customer.findById(custCancel._id)).outstandingBalance === 4000,
    "Customer outstandingBalance increased to 4000"
  );

  // A2. Reject empty cancellation reason
  const resCancelEmpty = createMockRes();
  await cancelSale(
    createMockReq(adminUser, { reason: "   " }, { id: sale1._id.toString() }),
    resCancelEmpty
  );
  assert(resCancelEmpty.statusCode === 400, "Empty cancellation reason rejected (HTTP 400)");
  assert(
    resCancelEmpty.data.message.toLowerCase().includes("reason"),
    "Error clarifies cancellation reason is required"
  );
  assert((await Product.findById(prod._id)).totalStock === 50, "Stock untouched on rejected cancel");

  // A3. Cancel sale1 with valid reason -> verify full FIFO & credit reversal
  const resCancel1 = createMockRes();
  await cancelSale(
    createMockReq(adminUser, { reason: "Duplicate invoice billed in error" }, { id: sale1._id.toString() }),
    resCancel1
  );
  assert(resCancel1.statusCode === 200, "Sale1 cancelled successfully (HTTP 200)");
  assert(resCancel1.data.status === "cancelled", "Sale1 status set to cancelled");
  assert(resCancel1.data.paymentStatus === "cancelled", "Sale1 paymentStatus set to cancelled");
  assert(
    resCancel1.data.cancellationReason === "Duplicate invoice billed in error",
    "Cancellation reason persisted on Sale"
  );
  assert((await StockBatch.findById(batchA._id)).remainingQty === 40, "Batch A restored exactly to 40");
  assert((await StockBatch.findById(batchB._id)).remainingQty === 60, "Batch B restored exactly to 60");
  assert((await Product.findById(prod._id)).totalStock === 100, "Product totalStock restored to 100");
  assert(
    (await Customer.findById(custCancel._id)).outstandingBalance === 0,
    "Customer outstandingBalance reversed back to 0"
  );

  // A4. Idempotency: repeated cancelSale call returns 200 without double restoration
  const resCancel1Dup = createMockRes();
  await cancelSale(
    createMockReq(adminUser, { reason: "Retry cancel" }, { id: sale1._id.toString() }),
    resCancel1Dup
  );
  assert(resCancel1Dup.statusCode === 200, "Repeated cancelSale call returns 200 idempotently");
  assert((await StockBatch.findById(batchA._id)).remainingQty === 40, "Batch A NOT double-restored");
  assert((await StockBatch.findById(batchB._id)).remainingQty === 60, "Batch B NOT double-restored");
  assert((await Product.findById(prod._id)).totalStock === 100, "Product totalStock NOT double-restored");
  assert(
    (await Customer.findById(custCancel._id)).outstandingBalance === 0,
    "Customer balance NOT negative after duplicate cancel"
  );

  // A5. Floor customer balance at 0 even if outstandingBalance < dueAmount
  const resSaleFloor = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custCancel._id,
      items: [{ productId: prod._id.toString(), quantity: 10 }],
      paidAmount: 0,
      paymentMethod: "credit",
      saleType: "credit"
    }),
    resSaleFloor
  );
  const saleFloor = resSaleFloor.data;
  await Customer.findByIdAndUpdate(custCancel._id, { outstandingBalance: 300 });
  const resCancelFloor = createMockRes();
  await cancelSale(
    createMockReq(adminUser, { reason: "Testing zero floor" }, { id: saleFloor._id.toString() }),
    resCancelFloor
  );
  assert(resCancelFloor.statusCode === 200, "Sale floor cancel succeeded");
  assert(
    (await Customer.findById(custCancel._id)).outstandingBalance === 0,
    "Customer outstandingBalance floored at 0 (never negative)"
  );

  // A6. Linked Order consistency on delivered sale cancellation + uninspected return voiding
  const resBookLinked = createMockRes();
  await createOrder(
    createMockReq(repUser, {
      customer: custCancel._id,
      items: [{ productId: prod._id.toString(), quantity: 10 }]
    }),
    resBookLinked
  );
  const linkedOrder = resBookLinked.data;
  assert(resBookLinked.statusCode === 201, "Linked order booked (10 units)");

  const resDelLinked = createMockRes();
  await deliverOrder(
    createMockReq(
      repUser,
      {
        paymentMethod: "credit",
        paidAmount: 0,
        returns: [
          {
            productId: prod._id.toString(),
            itemCode: prod.itemCode,
            itemName: prod.displayName,
            quantity: 1,
            returnPrice: 100,
            condition: "resellable"
          }
        ]
      },
      { id: linkedOrder._id.toString() }
    ),
    resDelLinked
  );
  assert(resDelLinked.statusCode === 200, "Linked order delivered with uninspected return (due 900)");
  const linkedSale = resDelLinked.data.sale;
  assert(
    (await Customer.findById(custCancel._id)).outstandingBalance === 900,
    "Customer balance increased by delivered dueAmount (900)"
  );

  const resCancelLinked = createMockRes();
  await cancelSale(
    createMockReq(adminUser, { reason: "Customer refused delivery later" }, { id: linkedSale._id.toString() }),
    resCancelLinked
  );
  assert(resCancelLinked.statusCode === 200, "Delivered sale with uninspected return cancelled");
  const updatedLinkedOrder = await Order.findById(linkedOrder._id);
  assert(updatedLinkedOrder.orderStatus === "cancelled", "Linked Order updated to cancelled");
  assert(updatedLinkedOrder.paymentStatus === "not_collected", "Linked Order paymentStatus reset");
  assert(updatedLinkedOrder.dueAmount === 0, "Linked Order dueAmount reset to 0");
  assert(
    updatedLinkedOrder.cancellationReason === "Customer refused delivery later",
    "Linked Order cancellationReason recorded"
  );
  assert((await Product.findById(prod._id)).totalStock === 100, "Stock restored to 100 after linked sale cancel");
  assert(
    (await Customer.findById(custCancel._id)).outstandingBalance === 0,
    "Customer balance restored to 0 after linked sale cancel"
  );
  const voidedLinkedReturn = await Return.findOne({ saleId: linkedSale._id });
  assert(voidedLinkedReturn.collectionStatus === "voided", "Uninspected linked return marked voided");

  // A7. Block sale cancellation if linked return has already been inspected/restocked
  const resSaleInsp = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custCancel._id,
      items: [{ productId: prod._id.toString(), quantity: 10 }],
      returns: [
        {
          productId: prod._id.toString(),
          itemCode: prod.itemCode,
          itemName: prod.displayName,
          quantity: 2,
          returnPrice: 100,
          returnTotal: 200,
          condition: "resellable"
        }
      ],
      paidAmount: 0,
      paymentMethod: "credit",
      saleType: "credit"
    }),
    resSaleInsp
  );
  assert(resSaleInsp.statusCode === 201, "Sale with return for inspection test created");
  const saleInsp = resSaleInsp.data;
  const retInsp = await Return.findOne({ saleId: saleInsp._id });
  assert(Boolean(retInsp), "Return doc created for saleInsp");

  const resInspect = createMockRes();
  await inspectReturn(
    createMockReq(
      managerUser,
      {
        inspections: [{ itemCode: prod.itemCode, approvedResellableQty: 2, rejectedQty: 0 }],
        inspectionNotes: "Good condition"
      },
      { id: retInsp._id.toString() }
    ),
    resInspect
  );
  assert(resInspect.statusCode === 200, "Linked return inspected & restocked");

  const resCancelBlockedInsp = createMockRes();
  await cancelSale(
    createMockReq(adminUser, { reason: "Attempt cancel after inspection" }, { id: saleInsp._id.toString() }),
    resCancelBlockedInsp
  );
  assert(
    resCancelBlockedInsp.statusCode === 400,
    "Sale cancellation BLOCKED (HTTP 400) when linked return is inspected/restocked"
  );
  assert(
    (await Sale.findById(saleInsp._id)).status === "active",
    "Sale remains active after blocked cancellation"
  );

  // A8. Block sale cancellation if linked return has already been dispatched to supplier
  const resSaleDisp = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custCancel._id,
      items: [{ productId: prod._id.toString(), quantity: 5 }],
      returns: [
        {
          productId: prod._id.toString(),
          itemCode: prod.itemCode,
          itemName: prod.displayName,
          quantity: 1,
          returnPrice: 100,
          returnTotal: 100,
          condition: "damaged"
        }
      ],
      paidAmount: 0,
      paymentMethod: "credit",
      saleType: "credit"
    }),
    resSaleDisp
  );
  assert(resSaleDisp.statusCode === 201, "Sale with return for dispatch test created");
  const saleDisp = resSaleDisp.data;
  const retDisp = await Return.findOne({ saleId: saleDisp._id });

  const resDispatch = createMockRes();
  await dispatchToSupplier(
    createMockReq(managerUser, {
      supplierName: "Integrity QA Supplier",
      dispatchItems: [
        { returnId: retDisp._id.toString(), itemCode: prod.itemCode, condition: "damaged" }
      ]
    }),
    resDispatch
  );
  assert(resDispatch.statusCode === 201, "Linked return dispatched to supplier");

  const resCancelBlockedDisp = createMockRes();
  await cancelSale(
    createMockReq(adminUser, { reason: "Attempt cancel after dispatch" }, { id: saleDisp._id.toString() }),
    resCancelBlockedDisp
  );
  assert(
    resCancelBlockedDisp.statusCode === 400,
    "Sale cancellation BLOCKED (HTTP 400) when linked return is dispatched"
  );
  assert(
    (await Sale.findById(saleDisp._id)).status === "active",
    "Sale remains active when linked return is dispatched"
  );

  console.log("\n===============================================================================");
  console.log("   SECTION B: SERVER-SIDE CREDIT LIMIT ENFORCEMENT");
  console.log("===============================================================================");

  // Snapshot current stock before credit limit tests
  const stockBeforeCreditTests = (await Product.findById(prod._id)).totalStock;

  // custCredit has creditLimit = 5000, outstandingBalance = 2000 -> availableCredit = 3000
  // B1. Reject POST /api/orders exceeding credit limit (35 units @ 100 = 3500 > 3000 available)
  const resOverOrder = createMockRes();
  await createOrder(
    createMockReq(repUser, {
      customer: custCredit._id,
      items: [{ productId: prod._id.toString(), quantity: 35 }]
    }),
    resOverOrder
  );
  assert(resOverOrder.statusCode === 400, "POST /api/orders rejects over-credit-limit order (HTTP 400)");
  assert(
    resOverOrder.data.message.includes("3000.00") && resOverOrder.data.availableCredit === 3000,
    "Rejection message clearly shows available credit (Rs. 3000.00)"
  );
  assert(
    (await Product.findById(prod._id)).totalStock === stockBeforeCreditTests,
    "Stock is NOT mutated when POST /api/orders is rejected for credit limit"
  );

  // B2. Reject POST /api/sales partial-credit sale exceeding credit limit (35 units = 3500, paid 400 -> due 3100 > 3000)
  const resOverSale = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custCredit._id,
      items: [{ productId: prod._id.toString(), quantity: 35 }],
      paidAmount: 400,
      paymentMethod: "cash",
      saleType: "credit"
    }),
    resOverSale
  );
  assert(resOverSale.statusCode === 400, "POST /api/sales rejects over-credit-limit partial sale (HTTP 400)");
  assert(
    resOverSale.data.message.includes("3000.00") && resOverSale.data.availableCredit === 3000,
    "Direct sale rejection shows available credit (Rs. 3000.00)"
  );
  assert(
    (await Product.findById(prod._id)).totalStock === stockBeforeCreditTests,
    "Stock is NOT mutated when POST /api/sales is rejected for credit limit"
  );

  // B3. Allow fully-paid cash sale (dueAmount === 0) even when amount > availableCredit
  const resCashSale = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custCredit._id,
      items: [{ productId: prod._id.toString(), quantity: 35 }],
      paidAmount: 4000,
      paymentMethod: "cash",
      saleType: "walk-in"
    }),
    resCashSale
  );
  assert(resCashSale.statusCode === 201, "Fully-paid cash sale allowed even above available credit");
  assert(resCashSale.data.dueAmount === 0, "Cash sale dueAmount is 0");

  // B4. Book order right at remaining credit limit (20 units @ 110 = 2200 <= 3000 available), test idempotent retry & delivery
  const idemKey = `INT-IDEM-${Date.now()}`;
  const resValidOrder1 = createMockRes();
  await createOrder(
    createMockReq(repUser, {
      customer: custCredit._id,
      items: [{ productId: prod._id.toString(), quantity: 20 }],
      idempotencyKey: idemKey
    }),
    resValidOrder1
  );
  assert(resValidOrder1.statusCode === 201, "Order within credit limit created (HTTP 201)");
  const bookedCreditOrder = resValidOrder1.data;
  const bookedNetTotal = bookedCreditOrder.netTotal;

  // Idempotent retry MUST succeed with 200 and not double-count
  const resValidOrderRetry = createMockRes();
  await createOrder(
    createMockReq(repUser, {
      customer: custCredit._id,
      items: [{ productId: prod._id.toString(), quantity: 20 }],
      idempotencyKey: idemKey
    }),
    resValidOrderRetry
  );
  assert(resValidOrderRetry.statusCode === 200, "Idempotent retry of POST /api/orders succeeds (HTTP 200)");
  assert(
    resValidOrderRetry.data._id.toString() === bookedCreditOrder._id.toString(),
    "Idempotent retry returns the exact same order"
  );

  // Deliver booked order on credit -> MUST succeed without double-counting booked credit
  const resDeliverCredit = createMockRes();
  await deliverOrder(
    createMockReq(
      repUser,
      { paymentMethod: "credit", paidAmount: 0 },
      { id: bookedCreditOrder._id.toString() }
    ),
    resDeliverCredit
  );
  assert(resDeliverCredit.statusCode === 200, "POST /api/orders/:id/deliver succeeds without double-counting");
  assert(
    (await Customer.findById(custCredit._id)).outstandingBalance === 2000 + bookedNetTotal,
    `Customer outstandingBalance updated once to ${2000 + bookedNetTotal}`
  );

  // Subsequent credit sale exceeding remaining limit is rejected
  const remainingAvail = 5000 - (2000 + bookedNetTotal);
  const resAfterDeliverOver = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custCredit._id,
      items: [{ productId: prod._id.toString(), quantity: 10 }],
      paidAmount: 0,
      paymentMethod: "credit",
      saleType: "credit"
    }),
    resAfterDeliverOver
  );
  assert(resAfterDeliverOver.statusCode === 400, "Credit sale exceeding remaining credit rejected");
  assert(
    resAfterDeliverOver.data.availableCredit === remainingAvail,
    `Available credit accurately reported as ${remainingAvail}`
  );

  // B5. Customer with creditLimit === 0 is unrestricted
  const resUnlimited = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custUnlimited._id,
      items: [{ productId: prod._id.toString(), quantity: 5 }],
      paidAmount: 0,
      paymentMethod: "credit",
      saleType: "credit"
    }),
    resUnlimited
  );
  assert(resUnlimited.statusCode === 201, "Customer with creditLimit=0 is not blocked");

  console.log("\n===============================================================================");
  console.log("   SECTION C: CHEQUE CLEARING & BOUNCE REVERSAL (PATCH /api/payments/:id/cheque-status)");
  console.log("===============================================================================");

  // C1. Verify RBAC middleware guard for cheque-status route
  const roleGuard = requireRole(["admin", "manager"]);
  let repAllowed = false;
  const resRepRbac = createMockRes();
  roleGuard(createMockReq(repUser), resRepRbac, () => {
    repAllowed = true;
  });
  assert(!repAllowed && resRepRbac.statusCode === 403, "RBAC blocks rep from updating cheque status (HTTP 403)");

  let managerAllowed = false;
  roleGuard(createMockReq(managerUser), createMockRes(), () => {
    managerAllowed = true;
  });
  assert(managerAllowed, "RBAC allows manager to update cheque status");

  // Seed two credit invoices for custCheque (Invoice 1: order-linked 1100; Invoice 2: direct sale 1100)
  // Ensure fresh stock batch so we have plenty of stock
  await StockBatch.create({
    productId: prod._id,
    batchNo: "B-INT-01C",
    billingPrice: 100,
    sellingPrice: 120,
    quantity: 100,
    remainingQty: 100,
    receivedDate: new Date("2026-01-20")
  });
  await Product.findByIdAndUpdate(prod._id, { $inc: { totalStock: 100 } });

  const resOrdChq = createMockRes();
  await createOrder(
    createMockReq(repUser, {
      customer: custCheque._id,
      items: [{ productId: prod._id.toString(), quantity: 10 }]
    }),
    resOrdChq
  );
  const ordChq = resOrdChq.data;

  const resDelChq = createMockRes();
  await deliverOrder(
    createMockReq(
      repUser,
      { paymentMethod: "credit", paidAmount: 0 },
      { id: ordChq._id.toString() }
    ),
    resDelChq
  );
  const inv1 = resDelChq.data.sale; // dueAmount = inv1.netTotal (fully credit)

  const resSaleChq2 = createMockRes();
  await createSale(
    createMockReq(repUser, {
      customer: custCheque._id,
      items: [{ productId: prod._id.toString(), quantity: 10 }],
      paidAmount: 200, // already partially paid in cash -> dueAmount = inv2.netTotal - 200
      paymentMethod: "cash",
      saleType: "credit"
    }),
    resSaleChq2
  );
  const inv2 = resSaleChq2.data;

  const initialChequeCustBal = (await Customer.findById(custCheque._id)).outstandingBalance;
  const inv1DueBefore = inv1.dueAmount;
  const inv2DueBefore = inv2.dueAmount;
  const inv2PaidBefore = inv2.paidAmount;
  assert(
    initialChequeCustBal === inv1DueBefore + inv2DueBefore,
    `custCheque initial balance (${initialChequeCustBal}) equals sum of inv1 + inv2 due`
  );

  // C2. Receive cash payment -> verify updateChequeStatus rejects non-cheque payment
  const resCashPay = createMockRes();
  await receivePayment(
    createMockReq(repUser, {
      customer: custCheque._id.toString(),
      amount: 100,
      paymentMethod: "cash",
      note: "Small cash installment"
    }),
    resCashPay
  );
  const cashPay = resCashPay.data;
  const resCashChequeErr = createMockRes();
  await updateChequeStatus(
    createMockReq(managerUser, { chequeStatus: "cleared" }, { id: cashPay._id.toString() }),
    resCashChequeErr
  );
  assert(resCashChequeErr.statusCode === 400, "Rejects cheque status update on cash payment (HTTP 400)");

  // C3. Receive pending Cheque #1 (to test CLEARING)
  const resChqPay1 = createMockRes();
  await receivePayment(
    createMockReq(repUser, {
      customer: custCheque._id.toString(),
      amount: 200,
      paymentMethod: "cheque",
      chequeNo: "CHQ-CLR-001",
      bankName: "Commercial Bank",
      chequeDate: "2026-12-15"
    }),
    resChqPay1
  );
  assert(resChqPay1.statusCode === 201, "Pending cheque #1 recorded");
  const chqPay1 = resChqPay1.data;
  assert(chqPay1.chequeStatus === "pending", "Cheque #1 defaults to pending");

  const resClear1 = createMockRes();
  await updateChequeStatus(
    createMockReq(managerUser, { chequeStatus: "cleared" }, { id: chqPay1._id.toString() }),
    resClear1
  );
  assert(resClear1.statusCode === 200, "Manager marked cheque #1 as cleared (HTTP 200)");
  assert(resClear1.data.chequeStatus === "cleared", "Cheque #1 status is cleared");
  assert(Boolean(resClear1.data.chequeStatusUpdatedAt), "chequeStatusUpdatedAt recorded");

  // Re-updating already cleared cheque is rejected
  const resClearAgain = createMockRes();
  await updateChequeStatus(
    createMockReq(adminUser, { chequeStatus: "returned", bounceReason: "Late try" }, { id: chqPay1._id.toString() }),
    resClearAgain
  );
  assert(resClearAgain.statusCode === 400, "Already cleared cheque cannot be modified (HTTP 400)");

  // C4. Receive pending Cheque #2 allocated across inv1 (full) and inv2 (partial) -> then BOUNCE
  const balBeforeChq2 = (await Customer.findById(custCheque._id)).outstandingBalance;
  const alloc1 = inv1DueBefore; // settles inv1 completely -> status becomes "paid"
  const alloc2 = 300; // partially settles inv2 -> status becomes "partial" (or stays partial)
  const chq2Amount = alloc1 + alloc2;

  const resChqPay2 = createMockRes();
  await receivePayment(
    createMockReq(repUser, {
      customer: custCheque._id.toString(),
      amount: chq2Amount,
      paymentMethod: "cheque",
      chequeNo: "CHQ-BNC-002",
      bankName: "Sampath Bank",
      chequeDate: "2026-12-20",
      allocations: [
        { invoice: inv1._id.toString(), invoiceNo: inv1.invoiceNo, allocatedAmount: alloc1 },
        { invoice: inv2._id.toString(), invoiceNo: inv2.invoiceNo, allocatedAmount: alloc2 }
      ]
    }),
    resChqPay2
  );
  assert(resChqPay2.statusCode === 201, "Cheque #2 recorded with 2 invoice allocations");
  const chqPay2 = resChqPay2.data;

  // Verify invoices settled & balance reduced before bounce
  const inv1AfterPay = await Sale.findById(inv1._id);
  const inv2AfterPay = await Sale.findById(inv2._id);
  const balAfterChq2 = (await Customer.findById(custCheque._id)).outstandingBalance;
  assert(inv1AfterPay.dueAmount === 0 && inv1AfterPay.paymentStatus === "paid", "Inv1 marked paid by cheque #2");
  assert(
    inv2AfterPay.dueAmount === inv2DueBefore - alloc2 && inv2AfterPay.paymentStatus === "partial",
    "Inv2 reduced by alloc2 and marked partial"
  );
  assert(
    balAfterChq2 === Math.max(0, balBeforeChq2 - chq2Amount),
    "Customer balance reduced by cheque #2 amount"
  );

  // C5. Reject marking cheque #2 returned WITHOUT bounce reason
  const resBounceNoReason = createMockRes();
  await updateChequeStatus(
    createMockReq(adminUser, { chequeStatus: "returned", bounceReason: "   " }, { id: chqPay2._id.toString() }),
    resBounceNoReason
  );
  assert(resBounceNoReason.statusCode === 400, "Returned cheque without bounce reason rejected (HTTP 400)");
  assert(
    (await Payment.findById(chqPay2._id)).chequeStatus === "pending",
    "Cheque #2 remains pending after missing-reason rejection"
  );

  // C6. Mark cheque #2 returned WITH valid bounce reason -> verify full reversal
  const resBounce2 = createMockRes();
  await updateChequeStatus(
    createMockReq(
      adminUser,
      { chequeStatus: "returned", bounceReason: "Insufficient funds in drawer account" },
      { id: chqPay2._id.toString() }
    ),
    resBounce2
  );
  assert(resBounce2.statusCode === 200, "Admin marked cheque #2 as returned (HTTP 200)");
  assert(resBounce2.data.chequeStatus === "returned", "Cheque #2 status updated to returned");
  assert(
    resBounce2.data.chequeBounceReason === "Insufficient funds in drawer account",
    "Bounce reason persisted on Payment"
  );

  // Customer outstandingBalance restored by payment.amount
  const balAfterBounce = (await Customer.findById(custCheque._id)).outstandingBalance;
  assert(
    balAfterBounce === balAfterChq2 + chq2Amount,
    `Customer balance restored by ${chq2Amount} (now ${balAfterBounce})`
  );

  // Allocated invoices re-opened accurately
  const inv1AfterBounce = await Sale.findById(inv1._id);
  const inv2AfterBounce = await Sale.findById(inv2._id);
  const ordChqAfterBounce = await Order.findById(ordChq._id);
  assert(
    inv1AfterBounce.dueAmount === inv1DueBefore &&
      inv1AfterBounce.paidAmount === 0 &&
      inv1AfterBounce.paymentStatus === "credit",
    "Inv1 re-opened back to full dueAmount & paymentStatus='credit'"
  );
  assert(
    ordChqAfterBounce.dueAmount === inv1DueBefore &&
      ordChqAfterBounce.paidAmount === 0 &&
      ordChqAfterBounce.paymentStatus === "credit",
    "Linked Order for Inv1 also re-opened consistently"
  );
  assert(
    inv2AfterBounce.dueAmount === inv2DueBefore &&
      inv2AfterBounce.paidAmount === inv2PaidBefore &&
      inv2AfterBounce.paymentStatus === "partial",
    "Inv2 re-opened back to pre-cheque dueAmount & paymentStatus='partial'"
  );

  // C7. Customer ledger includes bounce debit entry
  const resLedger = createMockRes();
  await getLedger(createMockReq(adminUser, {}, { id: custCheque._id.toString() }), resLedger);
  const bounceLedgerEntry = (resLedger.data.ledger || []).find((e) => e.type === "cheque_return");
  assert(
    Boolean(bounceLedgerEntry) && bounceLedgerEntry.debit === chq2Amount,
    "Customer ledger records cheque_return debit entry matching bounced amount"
  );

  // C8. Immutability once returned: further updates rejected with NO double reversal
  const resBounceAgain = createMockRes();
  await updateChequeStatus(
    createMockReq(managerUser, { chequeStatus: "cleared" }, { id: chqPay2._id.toString() }),
    resBounceAgain
  );
  assert(resBounceAgain.statusCode === 400, "Returned cheque cannot be changed to cleared (HTTP 400)");

  const resBounceDup = createMockRes();
  await updateChequeStatus(
    createMockReq(
      adminUser,
      { chequeStatus: "returned", bounceReason: "Duplicate bounce" },
      { id: chqPay2._id.toString() }
    ),
    resBounceDup
  );
  assert(resBounceDup.statusCode === 400, "Returned cheque cannot be bounced again (HTTP 400)");
  assert(
    (await Customer.findById(custCheque._id)).outstandingBalance === balAfterBounce,
    "Customer balance NOT double-incremented on repeated bounce attempt"
  );
  assert(
    (await Sale.findById(inv1._id)).dueAmount === inv1DueBefore,
    "Inv1 dueAmount NOT double-reopened on repeated bounce attempt"
  );

  console.log("\n===============================================================================");
  console.log(`   FINANCIAL INTEGRITY TEST SUMMARY: ${passCount}/${testCount} PASSED, 0 FAILED`);
  console.log("===============================================================================\n");

  await mongoose.disconnect();
}

runTests().catch(async (err) => {
  console.error("Test execution failed:", err);
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
});
