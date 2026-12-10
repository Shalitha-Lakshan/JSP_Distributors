/**
 * Force-End Trip Integration Test Suite
 *
 * Verifies POST /api/trips/:id/force-end across:
 * 1. RBAC guard: rep receives 403, manager & admin are authorized
 * 2. Validation: missing/blank reason (400), negative amounts (400), missing/invalid trip ID (404)
 * 3. Manager force-ending an active trip with expenses & defaulted 0 actuals
 * 4. Accurate expectedCashNet = max(0, cash - expenses), varianceCollections, audit metadata
 * 5. Rep can immediately start a new trip after force-end
 * 6. Admin force-ending with positive cash variance -> excessHandling.status = "unreconciled",
 *    followed by standard manager approval -> excessHandling.status = "reviewed"
 * 7. Blocking force-end on pending_audit and approved trips (400)
 * 8. Floor guard when expenses exceed expected cash (expectedCashNet = 0)
 */

const assert = require("assert");
const mongoose = require("mongoose");
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../../.env") });

const User = require("../models/User");
const Customer = require("../models/Customer");
const Product = require("../models/Product");
const Order = require("../models/Order");
const Payment = require("../models/Payment");
const TripSession = require("../models/TripSession");
const tripRoutes = require("../routes/tripRoutes");
const {
  startTrip,
  forceEndTrip,
  approveTrip,
  getTripDetails
} = require("../controllers/tripController");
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
    json(payload) {
      this.data = payload;
      return this;
    }
  };
}

let passed = 0;
let failed = 0;

function check(condition, label) {
  try {
    assert.ok(condition, label);
    passed += 1;
    console.log(`  [PASS] ${label}`);
  } catch (err) {
    failed += 1;
    console.error(`  [FAIL] ${label}`);
    throw err;
  }
}

async function runTests() {
  console.log("=====================================================");
  console.log("   FORCE-END TRIP INTEGRATION TEST SUITE             ");
  console.log("=====================================================");

  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) {
    throw new Error("MONGO_URI is missing in environment");
  }

  await mongoose.connect(mongoUri);
  console.log("Connected to MongoDB.\n");

  const ts = Date.now();
  const createdUserIds = [];
  const createdTripIds = [];

  try {
    // Setup test users
    const [repUser, managerUser, adminUser] = await User.create([
      {
        name: `ForceEnd Rep ${ts}`,
        email: `fe_rep_${ts}@test.local`,
        passwordHash: "hash",
        role: "rep",
        status: "active"
      },
      {
        name: `ForceEnd Manager ${ts}`,
        email: `fe_mgr_${ts}@test.local`,
        passwordHash: "hash",
        role: "manager",
        status: "active"
      },
      {
        name: `ForceEnd Admin ${ts}`,
        email: `fe_adm_${ts}@test.local`,
        passwordHash: "hash",
        role: "admin",
        status: "active"
      }
    ]);
    createdUserIds.push(repUser._id, managerUser._id, adminUser._id);

    // -----------------------------------------------------------------
    // 1. Verify route registration & RBAC (rep -> 403, manager/admin -> pass)
    // -----------------------------------------------------------------
    console.log("1. Route & RBAC Verification");
    const forceEndRouteLayer = tripRoutes.stack.find(
      (layer) =>
        layer.route &&
        layer.route.path === "/:id/force-end" &&
        layer.route.methods.post
    );
    check(Boolean(forceEndRouteLayer), "POST /:id/force-end route is registered on tripRoutes");

    const roleGuard = requireRole(["admin", "manager"]);

    // Rep should be blocked with 403
    let repNextCalled = false;
    const repRes = createMockRes();
    roleGuard(createMockReq(repUser), repRes, () => {
      repNextCalled = true;
    });
    check(repRes.statusCode === 403, "Sales rep calling force-end is rejected with HTTP 403");
    check(!repNextCalled, "Role guard does not invoke controller for rep");

    // Manager should pass
    let mgrNextCalled = false;
    const mgrGuardRes = createMockRes();
    roleGuard(createMockReq(managerUser), mgrGuardRes, () => {
      mgrNextCalled = true;
    });
    check(mgrNextCalled, "Manager passes requireRole(['admin', 'manager'])");

    // Admin should pass
    let admNextCalled = false;
    const admGuardRes = createMockRes();
    roleGuard(createMockReq(adminUser), admGuardRes, () => {
      admNextCalled = true;
    });
    check(admNextCalled, "Admin passes requireRole(['admin', 'manager'])");

    // -----------------------------------------------------------------
    // 2. Start active trip & test validation guardrails
    // -----------------------------------------------------------------
    console.log("\n2. Validation Guardrails");
    const startRes1 = createMockRes();
    await startTrip(createMockReq(repUser, { route: "Colombo North" }), startRes1);
    check(startRes1.statusCode === 201, "Rep starts initial active trip (201)");
    const trip1 = startRes1.data;
    createdTripIds.push(trip1._id);

    // Seed expected collections and expenses on trip1
    await TripSession.findByIdAndUpdate(trip1._id, {
      $set: {
        expectedCollections: { cash: 12000, cheque: 3500 },
        expenses: [
          { reason: "Fuel", amount: 1500 },
          { reason: "Meals", amount: 500 }
        ]
      }
    });

    // Invalid ID -> 404
    const badIdRes = createMockRes();
    await forceEndTrip(
      createMockReq(managerUser, { reason: "Test" }, { id: "not-an-object-id" }),
      badIdRes
    );
    check(badIdRes.statusCode === 404, "Invalid trip ID returns 404");

    // Non-existent valid ObjectId -> 404
    const missingIdRes = createMockRes();
    await forceEndTrip(
      createMockReq(
        managerUser,
        { reason: "Test" },
        { id: new mongoose.Types.ObjectId().toString() }
      ),
      missingIdRes
    );
    check(missingIdRes.statusCode === 404, "Non-existent trip ID returns 404");

    // Empty / whitespace reason -> 400
    const blankReasonRes = createMockRes();
    await forceEndTrip(
      createMockReq(managerUser, { reason: "   " }, { id: trip1._id.toString() }),
      blankReasonRes
    );
    check(blankReasonRes.statusCode === 400, "Blank reason is rejected with 400");

    // Negative actualCash -> 400
    const negCashRes = createMockRes();
    await forceEndTrip(
      createMockReq(
        managerUser,
        { reason: "Phone died", actualCash: -50 },
        { id: trip1._id.toString() }
      ),
      negCashRes
    );
    check(negCashRes.statusCode === 400, "Negative actualCash is rejected with 400");

    // Negative actualCheque -> 400
    const negChequeRes = createMockRes();
    await forceEndTrip(
      createMockReq(
        managerUser,
        { reason: "Phone died", actualCheque: -10 },
        { id: trip1._id.toString() }
      ),
      negChequeRes
    );
    check(negChequeRes.statusCode === 400, "Negative actualCheque is rejected with 400");

    // -----------------------------------------------------------------
    // 3. Manager Force-Ends Active Trip (default actuals = 0)
    // -----------------------------------------------------------------
    console.log("\n3. Manager Force-End with Default 0 Actuals & Expenses");
    const feRes1 = createMockRes();
    await forceEndTrip(
      createMockReq(
        managerUser,
        { reason: "Rep phone battery died on Colombo North route" },
        { id: trip1._id.toString() }
      ),
      feRes1
    );
    check(feRes1.statusCode === 200, "Manager successfully force-ends active trip (200)");
    check(feRes1.data.status === "pending_audit", "Trip status transitions to pending_audit");
    check(Boolean(feRes1.data.endTime), "Trip endTime is recorded");
    check(
      feRes1.data.forceEndedBy?._id?.toString() === managerUser._id.toString(),
      "forceEndedBy references manager user"
    );
    check(Boolean(feRes1.data.forceEndedAt), "forceEndedAt timestamp is recorded");
    check(
      feRes1.data.forceEndReason === "Rep phone battery died on Colombo North route",
      "forceEndReason is saved verbatim"
    );
    check(feRes1.data.actualCollections.cash === 0, "actualCash defaults to 0");
    check(feRes1.data.actualCollections.cheque === 0, "actualCheque defaults to 0");
    check(feRes1.data.expectedCashNet === 10000, "expectedCashNet = 12000 - 2000 = 10000");
    check(feRes1.data.varianceCollections.cash === -10000, "cashVariance = 0 - 10000 = -10000");
    check(feRes1.data.varianceCollections.cheque === -3500, "chequeVariance = 0 - 3500 = -3500");
    check(feRes1.data.excessHandling.status === "none", "excessHandling.status is 'none' when variance <= 0");

    // Verify getTripDetails populates forceEndedBy
    const detailRes = createMockRes();
    await getTripDetails(createMockReq(managerUser, {}, { id: trip1._id.toString() }), detailRes);
    check(detailRes.statusCode === 200, "getTripDetails returns 200 for force-ended trip");
    check(
      detailRes.data.forceEndedBy?.name === managerUser.name,
      "getTripDetails populates forceEndedBy.name"
    );

    // -----------------------------------------------------------------
    // 4. Reject Force-End on Already pending_audit Trip
    // -----------------------------------------------------------------
    console.log("\n4. Block Force-End on pending_audit Trip");
    const repeatFeRes = createMockRes();
    await forceEndTrip(
      createMockReq(
        adminUser,
        { reason: "Duplicate attempt" },
        { id: trip1._id.toString() }
      ),
      repeatFeRes
    );
    check(repeatFeRes.statusCode === 400, "Force-ending a pending_audit trip returns 400");

    // -----------------------------------------------------------------
    // 5. Rep Immediately Starts a New Active Trip
    // -----------------------------------------------------------------
    console.log("\n5. Rep Can Immediately Start New Trip After Force-End");
    const startRes2 = createMockRes();
    await startTrip(createMockReq(repUser, { route: "Kandy Highway" }), startRes2);
    check(startRes2.statusCode === 201, "Rep immediately starts a new trip after previous was force-ended (201)");
    const trip2 = startRes2.data;
    createdTripIds.push(trip2._id);
    check(trip2.status === "active", "New trip is active");

    // -----------------------------------------------------------------
    // 6. Admin Force-Ends with Excess Cash + AuditedNotes Alias + Approval
    // -----------------------------------------------------------------
    console.log("\n6. Admin Force-End with Positive Cash Variance & Approval Flow");
    await TripSession.findByIdAndUpdate(trip2._id, {
      $set: {
        expectedCollections: { cash: 5000, cheque: 2000 },
        expenses: [{ reason: "Parking", amount: 1000 }]
      }
    });

    const feRes2 = createMockRes();
    await forceEndTrip(
      createMockReq(
        adminUser,
        {
          auditedNotes: "Admin closed trip after manual cash handover",
          actualCash: 4500,
          actualCheque: 2000
        },
        { id: trip2._id.toString() }
      ),
      feRes2
    );
    check(feRes2.statusCode === 200, "Admin force-ends active trip using auditedNotes alias (200)");
    check(
      feRes2.data.forceEndReason === "Admin closed trip after manual cash handover",
      "auditedNotes stored as forceEndReason"
    );
    check(feRes2.data.expectedCashNet === 4000, "expectedCashNet = 5000 - 1000 = 4000");
    check(feRes2.data.varianceCollections.cash === 500, "cashVariance = 4500 - 4000 = +500");
    check(feRes2.data.varianceCollections.cheque === 0, "chequeVariance = 0");
    check(
      feRes2.data.excessHandling.status === "unreconciled",
      "Positive cash variance sets excessHandling.status = 'unreconciled'"
    );

    // Approve via standard manager audit approval
    const approveRes = createMockRes();
    await approveTrip(
      createMockReq(
        managerUser,
        { auditNotes: "Verified Rs. 500 excess cash in safe" },
        { id: trip2._id.toString() }
      ),
      approveRes
    );
    check(approveRes.statusCode === 200, "Force-ended trip enters and completes standard approval queue (200)");
    check(approveRes.data.status === "approved", "Trip status is now approved");
    check(
      approveRes.data.excessHandling.status === "reviewed",
      "Excess cash marked as reviewed on approval"
    );

    // Block force-ending an approved trip
    const feApprovedRes = createMockRes();
    await forceEndTrip(
      createMockReq(
        adminUser,
        { reason: "Should fail on approved trip" },
        { id: trip2._id.toString() }
      ),
      feApprovedRes
    );
    check(feApprovedRes.statusCode === 400, "Force-ending an approved trip returns 400");

    // -----------------------------------------------------------------
    // 7. Floor Guard: Expenses > Expected Cash -> expectedCashNet = 0
    // -----------------------------------------------------------------
    console.log("\n7. Floor Guard when Expenses Exceed Gross Cash");
    const startRes3 = createMockRes();
    await startTrip(createMockReq(repUser, { route: "Galle Road" }), startRes3);
    const trip3 = startRes3.data;
    createdTripIds.push(trip3._id);

    await TripSession.findByIdAndUpdate(trip3._id, {
      $set: {
        expectedCollections: { cash: 500, cheque: 0 },
        expenses: [{ reason: "Emergency tire repair", amount: 1200 }]
      }
    });

    const feRes3 = createMockRes();
    await forceEndTrip(
      createMockReq(
        managerUser,
        { reason: "Vehicle breakdown", actualCash: 0, actualCheque: 0 },
        { id: trip3._id.toString() }
      ),
      feRes3
    );
    check(feRes3.statusCode === 200, "Force-end succeeds when expenses exceed expected cash (200)");
    check(feRes3.data.expectedCashNet === 0, "expectedCashNet floors at 0");
    check(feRes3.data.varianceCollections.cash === 0, "cashVariance = 0 - 0 = 0");
    check(feRes3.data.excessHandling.status === "none", "excessHandling.status = 'none'");

    console.log("\n=====================================================");
    console.log(`ALL TESTS PASSED: ${passed} passed, ${failed} failed`);
    console.log("=====================================================");
  } finally {
    if (createdTripIds.length > 0) {
      await TripSession.deleteMany({ _id: { $in: createdTripIds } });
    }
    if (createdUserIds.length > 0) {
      await User.deleteMany({ _id: { $in: createdUserIds } });
    }
    await mongoose.disconnect();
  }
}

runTests().catch((err) => {
  console.error("\nTEST SUITE FAILED:", err.message || err);
  process.exit(1);
});
