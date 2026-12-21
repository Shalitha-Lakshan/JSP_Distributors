/**
 * Integration Test Suite: P0 Accounting, Data Integrity, Concurrency & RBAC Fixes
 *
 * Verifies:
 *  1. Customer ledger does NOT double-credit booking/delivery/POS returns (closingBalance === outstandingBalance)
 *  2. Sale cancellation voids linked payments, decrements active trip expectedCollections, and blocks cheque bounce
 *  3. Bounced cheques excluded from Daily Closing & Manager Dashboard, decrement active trip cheques,
 *     and tabletCleanup skips paid sales with pending cheques
 *  4. RBAC blocks rep from stock/add, returns/:id/receive, monthly-supplier-summary, DELETE orders/:id,
 *     and accessing another rep's orders/sales/daily-closing
 *  5. Deactivated admin blocked at login and requireAuth
 *  6. Regex injection (?q=[) and invalid ObjectId return 200/400 without crashing Express 4
 *  7. Delivered orders preserve sellingLineTotal (non-zero profit) & atomic locks prevent double delivery / double PO receive
 *
 * Run: node server/src/scripts/testP0SecurityAndAccountingFixes.js
 */

const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "qa_test_secret_key_jsp";

const app = require("../app");
const User = require("../models/User");
const Category = require("../models/Category");
const Product = require("../models/Product");
const StockBatch = require("../models/StockBatch");
const Customer = require("../models/Customer");
const Order = require("../models/Order");
const Sale = require("../models/Sale");
const Payment = require("../models/Payment");
const Return = require("../models/Return");
const TripSession = require("../models/TripSession");
const PurchaseOrder = require("../models/PurchaseOrder");
const MonthlySalesSnapshot = require("../models/MonthlySalesSnapshot");

const { createSale, cancelSale, tabletCleanup } = require("../controllers/salesController");
const { createOrder, deliverOrder } = require("../controllers/orderController");
const { getLedger } = require("../controllers/customerController");
const { receivePayment, updateChequeStatus } = require("../controllers/paymentController");
const { getDailyClosing, getManagerDashboard } = require("../controllers/reportController");
const { createRequisition, receiveRequisition } = require("../controllers/purchaseOrderController");
const { searchProducts } = require("../controllers/productController");
const { login } = require("../controllers/authController");
const { requireAuth } = require("../middleware/auth");

const QA_MONGO_URI = "mongodb://127.0.0.1:27017/jsp_distributors_qa_test";

let passed = 0;
let failed = 0;

function assert(condition, label, detail = "") {
  if (condition) {
    console.log(`  [PASS] ${label}`);
    passed++;
  } else {
    console.error(`  [FAIL] ${label}${detail ? ` -> ${detail}` : ""}`);
    failed++;
  }
}

function mockReq({ body = {}, params = {}, query = {}, user = null, headers = {} } = {}) {
  return { body, params, query, user, headers };
}

function mockRes() {
  const res = { statusCode: 200, data: null };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.data = payload;
    return res;
  };
  return res;
}

async function runTests() {
  console.log("\n===============================================================================");
  console.log("   P0 ACCOUNTING, CONCURRENCY & RBAC INTEGRATION TEST SUITE");
  console.log("===============================================================================\n");

  await mongoose.connect(QA_MONGO_URI);
  console.log(`Connected to QA Database: ${QA_MONGO_URI}`);

  await Promise.all([
    User.deleteMany({}),
    Category.deleteMany({}),
    Product.deleteMany({}),
    StockBatch.deleteMany({}),
    Customer.deleteMany({}),
    Order.deleteMany({}),
    Sale.deleteMany({}),
    Payment.deleteMany({}),
    Return.deleteMany({}),
    TripSession.deleteMany({}),
    PurchaseOrder.deleteMany({}),
    MonthlySalesSnapshot.deleteMany({})
  ]);

  const pwHash = await bcrypt.hash("test1234", 10);
  const [adminUser, inactiveAdmin, rep1, rep2] = await User.create([
    { name: "Active Admin", email: "admin@p0.test", passwordHash: pwHash, role: "admin", status: "active", approvalStatus: "approved" },
    { name: "Inactive Admin", email: "inactive-admin@p0.test", passwordHash: pwHash, role: "admin", status: "inactive", approvalStatus: "approved" },
    { name: "Rep One", email: "rep1@p0.test", passwordHash: pwHash, role: "rep", status: "active", approvalStatus: "approved" },
    { name: "Rep Two", email: "rep2@p0.test", passwordHash: pwHash, role: "rep", status: "active", approvalStatus: "approved" }
  ]);

  const cat = await Category.create({ name: "Spices", status: "active" });
  const prod = await Product.create({
    itemCode: "P0-TUR-50",
    productName: "Turmeric Powder",
    variant: "50g",
    displayName: "Turmeric Powder 50g",
    category: cat._id,
    supplier: "Ruhunu Foods",
    currentBillingPrice: 100,
    currentSellingPrice: 125,
    totalStock: 100,
    reorderLevel: 10,
    status: "active"
  });
  await StockBatch.create({
    productId: prod._id,
    batchNo: "B-P0-001",
    billingPrice: 100,
    sellingPrice: 125,
    quantity: 100,
    remainingQty: 100,
    receivedDate: new Date()
  });

  const cust = await Customer.create({
    name: "Padaviya Stores",
    phone: "0771234567",
    address: "Main St",
    route: "Padaviya / Parakramapura (පදවිය / පරාක්රමපුර)",
    customerType: "credit",
    creditLimit: 50000,
    outstandingBalance: 0
  });

  const trip1 = await TripSession.create({
    tripNo: "TRIP-P0-1",
    rep: rep1._id,
    route: "Padaviya / Parakramapura (පදවිය / පරාක්රමපුර)",
    status: "active",
    expectedCollections: { cash: 0, cheque: 0 }
  });

  // ── 1. Ledger does NOT double-credit invoice returns + Profit tracking on delivered order ──
  console.log("\n>>> Section 1: Ledger Return Double-Credit Fix & Delivered Order Profit <<<");
  const ordRes = mockRes();
  await createOrder(
    mockReq({
      user: rep1,
      body: {
        customer: cust._id,
        items: [{ productId: prod._id, quantity: 10 }],
        returns: [
          {
            productId: prod._id,
            itemCode: prod.itemCode,
            itemName: prod.displayName,
            quantity: 2,
            returnPrice: 100,
            condition: "expired",
            collectionStatus: "proposed"
          }
        ]
      }
    }),
    ordRes
  );
  assert(ordRes.statusCode === 201, "Order booked with proposed return (201)");
  assert(
    ordRes.data.items[0].usedBatches[0].sellingLineTotal === 1250,
    "Order.usedBatches stores sellingLineTotal = 1250 (10 * 125)",
    `got ${ordRes.data.items[0].usedBatches[0].sellingLineTotal}`
  );

  // Deliver order with Rs. 300 cash (netTotal = 1000 - 200 = 800, due = 500)
  const delRes = mockRes();
  await deliverOrder(
    mockReq({
      user: rep1,
      params: { id: ordRes.data._id.toString() },
      body: {
        paymentMethod: "cash",
        paidAmount: 300,
        returns: [
          {
            productId: prod._id,
            itemCode: prod.itemCode,
            itemName: prod.displayName,
            quantity: 2,
            returnPrice: 100,
            condition: "expired",
            collectionStatus: "collected"
          }
        ]
      }
    }),
    delRes
  );
  assert(delRes.statusCode === 200, "Order delivered successfully (200)");
  const deliveredSale = delRes.data.sale;
  const batchProfit =
    deliveredSale.items[0].usedBatches[0].sellingLineTotal -
    deliveredSale.items[0].usedBatches[0].lineTotal;
  assert(batchProfit === 250, "Delivered sale has real profit = 250 (not 0)", `got ${batchProfit}`);

  // Attempt concurrent/duplicate delivery -> must be blocked
  const dupDelRes = mockRes();
  await deliverOrder(
    mockReq({
      user: rep1,
      params: { id: ordRes.data._id.toString() },
      body: { paymentMethod: "cash", paidAmount: 300 }
    }),
    dupDelRes
  );
  assert(dupDelRes.statusCode === 400 || dupDelRes.statusCode === 409, "Second deliverOrder blocked", `status=${dupDelRes.statusCode}`);

  // Check Customer Ledger: Debit 800 (netTotal), Credit 300 (cash payment), NO extra 200 return credit => Closing Balance === 500
  const ledgerRes = mockRes();
  await getLedger(mockReq({ user: adminUser, params: { id: cust._id.toString() } }), ledgerRes);
  const refreshedCust = await Customer.findById(cust._id);
  assert(refreshedCust.outstandingBalance === 500, "Customer outstandingBalance is 500", `got ${refreshedCust.outstandingBalance}`);
  assert(
    ledgerRes.data.totals.closingBalance === 500,
    "Ledger closingBalance equals 500 (delivery return NOT double-credited)",
    `got ${ledgerRes.data.totals.closingBalance}`
  );

  // ── 2. Sale Cancellation Voids Linked Payments, Decrements Active Trip & Blocks Cheque Bounce ──
  console.log("\n>>> Section 2: Sale Cancellation Payment Voiding & Trip Expected Collections <<<");
  const chequeSaleRes = mockRes();
  await createSale(
    mockReq({
      user: rep1,
      body: {
        customer: cust._id,
        items: [{ productId: prod._id, quantity: 4 }], // 400
        paidAmount: 400,
        paymentMethod: "cheque",
        chequeBank: "BOC",
        chequeNo: "CHQ-CANCEL-1",
        chequeDate: new Date().toISOString()
      }
    }),
    chequeSaleRes
  );
  assert(chequeSaleRes.statusCode === 201, "Cheque sale created (201)");
  const tripAfterChequeSale = await TripSession.findById(trip1._id);
  assert(tripAfterChequeSale.expectedCollections.cheque === 400, "Trip expected cheque increased to 400");

  const linkedChequePay = await Payment.findOne({ chequeNo: "CHQ-CANCEL-1" });
  assert(Boolean(linkedChequePay), "Cheque payment created for sale");

  const cancelRes = mockRes();
  await cancelSale(
    mockReq({
      user: adminUser,
      params: { id: chequeSaleRes.data._id.toString() },
      body: { reason: "Customer cancelled at counter" }
    }),
    cancelRes
  );
  assert(cancelRes.statusCode === 200, "Cheque sale cancelled (200)");

  const voidedPay = await Payment.findById(linkedChequePay._id);
  assert(voidedPay.status === "voided", "Linked payment marked status='voided'", `got ${voidedPay.status}`);

  const tripAfterCancel = await TripSession.findById(trip1._id);
  assert(
    tripAfterCancel.expectedCollections.cheque === 0,
    "Active trip expected cheque decremented back to 0 on sale cancel",
    `got ${tripAfterCancel.expectedCollections.cheque}`
  );

  // Bouncing a voided payment must be blocked (400)
  const bounceVoidRes = mockRes();
  await updateChequeStatus(
    mockReq({
      user: adminUser,
      params: { id: linkedChequePay._id.toString() },
      body: { chequeStatus: "returned", bounceReason: "Insufficient funds" }
    }),
    bounceVoidRes
  );
  assert(bounceVoidRes.statusCode === 400, "Cheque bounce blocked on voided/cancelled sale payment (400)");

  // ── 3. Bounced Cheques Excluded from Reports & Active Trip + tabletCleanup Skips Pending Cheques ──
  console.log("\n>>> Section 3: Bounced Cheque Report Exclusion & tabletCleanup Safeguard <<<");
  const recChequeRes = mockRes();
  await receivePayment(
    mockReq({
      user: rep1,
      body: {
        customer: cust._id,
        amount: 200,
        paymentMethod: "cheque",
        chequeNo: "CHQ-BOUNCE-1",
        bankName: "Peoples Bank",
        chequeDate: new Date().toISOString(),
        allocations: [{ invoice: deliveredSale._id, invoiceNo: deliveredSale.invoiceNo, allocatedAmount: 200 }]
      }
    }),
    recChequeRes
  );
  assert(recChequeRes.statusCode === 201, "Cheque payment of 200 recorded (201)");

  const bounceRes = mockRes();
  await updateChequeStatus(
    mockReq({
      user: adminUser,
      params: { id: recChequeRes.data._id.toString() },
      body: { chequeStatus: "returned", bounceReason: "Signature mismatch" }
    }),
    bounceRes
  );
  assert(bounceRes.statusCode === 200, "Cheque marked returned (200)");

  const tripAfterBounce = await TripSession.findById(trip1._id);
  assert(
    tripAfterBounce.expectedCollections.cheque === 0,
    "Active trip expected cheque decremented to 0 after bounce",
    `got ${tripAfterBounce.expectedCollections.cheque}`
  );

  const dcRes = mockRes();
  await getDailyClosing(mockReq({ user: adminUser, query: { tripId: trip1._id.toString() } }), dcRes);
  assert(
    dcRes.data.collectionsBreakdown.creditPayments.cheque === 0 &&
      dcRes.data.expectedCollections.cheque === 0,
    "Daily closing excludes bounced cheque from collected cheque totals",
    JSON.stringify(dcRes.data.collectionsBreakdown)
  );

  const mgrRes = mockRes();
  await getManagerDashboard(mockReq({ user: adminUser, query: {} }), mgrRes);
  const chequeMixVal = Array.isArray(mgrRes.data.paymentMix)
    ? Number(
        (mgrRes.data.paymentMix.find((e) =>
          String(e.name || e.method || "").toLowerCase().includes("cheque")
        )?.value) || 0
      )
    : Number(mgrRes.data.paymentMix?.cheque || 0);
  assert(
    mgrRes.data.totalCashCollected === 300 &&
      chequeMixVal === 0 &&
      mgrRes.data.repLeaderboard?.[0]?.collections === 300,
    "Manager dashboard & leaderboard exclude bounced/voided cheques (only Rs. 300 cash counted)",
    `totalCashCollected=${mgrRes.data.totalCashCollected}, paymentMix=${JSON.stringify(mgrRes.data.paymentMix)}, lb=${JSON.stringify(mgrRes.data.repLeaderboard)}`
  );

  // tabletCleanup must skip old paid sales with pending cheque
  const oldDate = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);
  const oldPaidChequeSale = await Sale.create({
    invoiceNo: "INV-OLD-PENDING-CHQ",
    customer: cust._id,
    cashier: adminUser._id,
    items: [],
    orderTotal: 500,
    subtotal: 500,
    netTotal: 500,
    paidAmount: 500,
    dueAmount: 0,
    paymentMethod: "cheque",
    paymentStatus: "paid",
    status: "active",
    createdAt: oldDate
  });
  await Payment.create({
    paymentNo: "PAY-OLD-PENDING-CHQ",
    customer: cust._id,
    amount: 500,
    paymentMethod: "cheque",
    chequeNo: "CHQ-OLD-1",
    bankName: "HNB",
    chequeStatus: "pending",
    allocations: [{ invoice: oldPaidChequeSale._id, invoiceNo: oldPaidChequeSale.invoiceNo, allocatedAmount: 500 }],
    createdAt: oldDate
  });

  const cleanupRes = mockRes();
  await tabletCleanup(mockReq({ user: adminUser }), cleanupRes);
  const stillExists = await Sale.findById(oldPaidChequeSale._id);
  assert(Boolean(stillExists), "tabletCleanup skipped old paid sale that still has a pending cheque");

  // ── 4. RBAC, Deactivated Admin & Regex/Invalid-ID Error Handling ──
  console.log("\n>>> Section 4: RBAC, Deactivated Admin & Express 4 Error Safety <<<");
  const inactiveLoginRes = mockRes();
  await login(
    mockReq({ body: { email: "inactive-admin@p0.test", password: "test1234" } }),
    inactiveLoginRes
  );
  assert(inactiveLoginRes.statusCode === 403, "Inactive admin blocked at login (403)", `got ${inactiveLoginRes.statusCode}`);

  const inactiveToken = jwt.sign({ id: inactiveAdmin._id, role: "admin" }, process.env.JWT_SECRET);
  const authRes = mockRes();
  let nextCalled = false;
  await requireAuth(
    mockReq({ headers: { authorization: `Bearer ${inactiveToken}` } }),
    authRes,
    () => { nextCalled = true; }
  );
  assert(!nextCalled && authRes.statusCode === 403, "Inactive admin blocked by requireAuth (403)");

  // Regex injection test
  const searchRes = mockRes();
  await searchProducts(mockReq({ user: rep1, query: { q: "[" } }), searchRes);
  assert(searchRes.statusCode === 200 && Array.isArray(searchRes.data), "searchProducts handles unescaped regex '[' safely (200)");

  // Start ephemeral HTTP server to test real Express routing, RBAC & async error forwarding
  const server = app.listen(0);
  const port = server.address().port;
  const rep1Token = jwt.sign({ id: rep1._id, role: "rep" }, process.env.JWT_SECRET);
  const rep2Token = jwt.sign({ id: rep2._id, role: "rep" }, process.env.JWT_SECRET);
  const adminToken = jwt.sign({ id: adminUser._id, role: "admin" }, process.env.JWT_SECRET);

  try {
    const fetchJson = async (method, urlPath, token, body) => {
      const resp = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      return { status: resp.status, data: await resp.json().catch(() => ({})) };
    };

    const rStock = await fetchJson("POST", "/api/stock/add", rep1Token, { productId: prod._id, quantity: 5, billingPrice: 1, sellingPrice: 1 });
    assert(rStock.status === 403, "RBAC: Rep blocked from POST /api/stock/add (403)", `got ${rStock.status}`);

    const rSummary = await fetchJson("GET", "/api/returns/monthly-supplier-summary", rep1Token);
    assert(rSummary.status === 403, "RBAC: Rep blocked from GET /api/returns/monthly-supplier-summary (403)", `got ${rSummary.status}`);

    const rReceive = await fetchJson("POST", `/api/returns/${new mongoose.Types.ObjectId()}/receive`, rep1Token, {});
    assert(rReceive.status === 403, "RBAC: Rep blocked from POST /api/returns/:id/receive (403)", `got ${rReceive.status}`);

    const rDelOrder = await fetchJson("DELETE", `/api/orders/${ordRes.data._id}`, rep1Token);
    assert(rDelOrder.status === 403, "RBAC: Rep blocked from DELETE /api/orders/:id (403)", `got ${rDelOrder.status}`);

    const rOtherOrder = await fetchJson("GET", `/api/orders/${ordRes.data._id}`, rep2Token);
    assert(rOtherOrder.status === 403, "RBAC: Rep2 blocked from reading Rep1's order (403)", `got ${rOtherOrder.status}`);

    const rOtherSale = await fetchJson("GET", `/api/sales/${deliveredSale._id}`, rep2Token);
    assert(rOtherSale.status === 403, "RBAC: Rep2 blocked from reading Rep1's sale (403)", `got ${rOtherSale.status}`);

    const rOtherClosing = await fetchJson("GET", `/api/reports/daily-closing?tripId=${trip1._id}`, rep2Token);
    assert(rOtherClosing.status === 403, "RBAC: Rep2 blocked from reading Rep1's daily closing (403)", `got ${rOtherClosing.status}`);

    const rBadId = await fetchJson("GET", "/api/products/not-a-valid-object-id", adminToken);
    assert(rBadId.status === 400, "Express 4 async CastError returns 400 without crashing server", `got ${rBadId.status}`);

    const rRegexHttp = await fetchJson("GET", "/api/products/search?q=%5B", adminToken);
    assert(rRegexHttp.status === 200, "HTTP GET /api/products/search?q=[ returns 200 safely", `got ${rRegexHttp.status}`);
  } finally {
    server.close();
  }

  // ── 5. PurchaseOrder Atomic Receive Validation ──
  console.log("\n>>> Section 5: PurchaseOrder Pre-Validation & Atomic Receive <<<");
  const poCreateRes = mockRes();
  await createRequisition(
    mockReq({
      user: adminUser,
      body: {
        supplier: "Ruhunu Foods",
        items: [{ productId: prod._id, orderQty: 15 }]
      }
    }),
    poCreateRes
  );
  assert(poCreateRes.statusCode === 201, "PO created (201)");

  const stockBeforeBadReceive = (await Product.findById(prod._id)).totalStock;
  const badRecvRes = mockRes();
  await receiveRequisition(
    mockReq({
      user: adminUser,
      params: { id: poCreateRes.data._id.toString() },
      body: { items: [{ productId: prod._id, receivedQty: -5 }] }
    }),
    badRecvRes
  );
  assert(badRecvRes.statusCode === 400, "Invalid PO receive qty rejected (400)");
  assert(
    (await Product.findById(prod._id)).totalStock === stockBeforeBadReceive,
    "Product stock untouched after rejected PO receive"
  );

  // Concurrent receive simulation: only 1 succeeds
  const [recvA, recvB] = await Promise.all([
    (async () => {
      const r = mockRes();
      await receiveRequisition(
        mockReq({
          user: adminUser,
          params: { id: poCreateRes.data._id.toString() },
          body: { items: [{ productId: prod._id, receivedQty: 15, billingPrice: 100, sellingPrice: 125 }] }
        }),
        r
      );
      return r;
    })(),
    (async () => {
      const r = mockRes();
      await receiveRequisition(
        mockReq({
          user: adminUser,
          params: { id: poCreateRes.data._id.toString() },
          body: { items: [{ productId: prod._id, receivedQty: 15, billingPrice: 100, sellingPrice: 125 }] }
        }),
        r
      );
      return r;
    })()
  ]);

  const successCount = [recvA, recvB].filter((r) => r.statusCode === 200).length;
  assert(successCount === 1, "Concurrent PO receive allows exactly 1 intake (no duplicate batches)", `statuses=${recvA.statusCode},${recvB.statusCode}`);
  assert(
    (await Product.findById(prod._id)).totalStock === stockBeforeBadReceive + 15,
    "Product stock incremented exactly once (+15)"
  );

  console.log("\n===============================================================================");
  console.log(`   P0 FIXES TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log("===============================================================================\n");

  await mongoose.disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(async (err) => {
  console.error("Test suite crashed:", err);
  try {
    await mongoose.disconnect();
  } catch {}
  process.exit(1);
});
