const Return = require("../models/Return");
const SupplierReturn = require("../models/SupplierReturn");
const Product = require("../models/Product");
const StockBatch = require("../models/StockBatch");
const Sale = require("../models/Sale");
const Customer = require("../models/Customer");
const TripSession = require("../models/TripSession");

/**
 * Fetch all customer returns that have NOT been dispatched yet, flattened as pending items.
 * GET /api/returns/pending
 */
exports.getPendingReturns = async (req, res) => {
  try {
    // Find non-voided returns that contain at least one item that is not dispatched
    const returns = await Return.find({
      collectionStatus: { $ne: "voided" },
      $or: [
        { "items.status": { $ne: "dispatched" } },
        { status: "pending" } // Fallback for old documents
      ]
    })
      .sort({ createdAt: -1 })
      .populate("customer", "name code phone")
      .populate("cashier", "name")
      .populate({
        path: "items.productId",
        select: "supplier displayName itemCode"
      });

    const pendingItems = [];
    returns.forEach((ret) => {
      ret.items.forEach((item) => {
        // We consider an item pending dispatch if its status is not 'dispatched'
        // and not 100% approved/restocked into sellable warehouse inventory
        if (item.status !== "dispatched") {
          const restockedQty = Number(item.approvedResellableQty || 0);
          const rejectedQty = Number(item.rejectedQty || 0);
          if (
            item.inspectionStatus === "approved" &&
            restockedQty >= item.quantity &&
            rejectedQty === 0
          ) {
            return;
          }

          const dispatchableQty =
            rejectedQty > 0 ? rejectedQty : Math.max(0, item.quantity - restockedQty);
          if (dispatchableQty <= 0) {
            return;
          }

          const dispatchTotal = Math.round(dispatchableQty * Number(item.returnPrice || 0) * 100) / 100;

          pendingItems.push({
            returnId: ret._id,
            invoiceNo: ret.invoiceNo,
            orderNo: ret.orderNo,
            returnSource: ret.returnSource || "direct",
            customer: ret.customer,
            createdAt: ret.createdAt,
            productId: item.productId?._id || item.productId,
            // Extract supplier from populated product or default to "Ruhunu Foods"
            supplier: item.productId?.supplier || "Ruhunu Foods",
            itemCode: item.itemCode,
            itemName: item.itemName,
            quantity: dispatchableQty,
            originalQuantity: item.quantity,
            approvedResellableQty: restockedQty,
            rejectedQty,
            inspectionStatus: item.inspectionStatus || ret.inspectionStatus || "pending_inspection",
            returnPrice: item.returnPrice,
            returnTotal: dispatchTotal,
            condition: item.condition,
            reason: item.reason,
            originalInvoiceNo: item.originalInvoiceNo || ret.invoiceNo,
            // Unique key for tracking selection in frontend
            key: `${ret._id}-${item.itemCode}-${item.condition}`
          });
        }
      });
    });

    res.json(pendingItems);
  } catch (err) {
    res.status(500).json({ message: err.message || "Failed to fetch pending returns" });
  }
};

/**
 * Fetch history of dispatches to supplier.
 * GET /api/returns/dispatched
 */
exports.getDispatchHistory = async (req, res) => {
  try {
    const dispatches = await SupplierReturn.find()
      .sort({ dispatchedAt: -1 })
      .populate("dispatchedBy", "name");

    res.json(dispatches);
  } catch (err) {
    res.status(500).json({ message: err.message || "Failed to fetch dispatch history" });
  }
};

/**
 * Dispatch specific customer return items back to a designated supplier.
 * POST /api/returns/dispatch
 * Payload: { supplierName: string, dispatchItems: [{ returnId, itemCode, condition }] }
 */
exports.dispatchToSupplier = async (req, res) => {
  try {
    const { supplierName, dispatchItems, transportRef, settlementNotes } = req.body;

    if (!supplierName) {
      return res.status(400).json({ message: "Supplier Name is required" });
    }

    if (!dispatchItems || !Array.isArray(dispatchItems) || dispatchItems.length === 0) {
      return res.status(400).json({ message: "Invalid or empty dispatchItems list" });
    }

    // Generate unique supplier invoice number
    const supplierInvoiceNo = `SRI-${Date.now()}`;
    const userId = req.user?._id || req.user?.id; // from requireAuth middleware

    const aggregatedItemsMap = new Map();
    let totalAmount = 0;

    // Process each item to dispatch
    for (const dItem of dispatchItems) {
      const { returnId, itemCode, condition } = dItem;

      // Find the parent customer return document
      const retDoc = await Return.findById(returnId);
      if (!retDoc || retDoc.collectionStatus === "voided") continue;

      // Find the specific item in the items array
      const itemToUpdate = retDoc.items.find(
        (item) => item.itemCode === itemCode && item.condition === condition
      );

      if (!itemToUpdate || itemToUpdate.status === "dispatched") {
        continue; // Skip if not found or already dispatched
      }

      const restockedQty = Number(itemToUpdate.approvedResellableQty || 0);
      const rejectedQty = Number(itemToUpdate.rejectedQty || 0);
      const dispatchQty =
        rejectedQty > 0 ? rejectedQty : Math.max(0, itemToUpdate.quantity - restockedQty);
      if (dispatchQty <= 0) {
        continue; // Fully approved & restocked into sellable warehouse stock
      }

      // Mark item as dispatched
      itemToUpdate.status = "dispatched";
      itemToUpdate.supplierInvoiceNo = supplierInvoiceNo;
      itemToUpdate.dispatchedAt = new Date();

      // Aggregate item details for the SupplierReturn invoice
      const itemTotal = Math.round(dispatchQty * Number(itemToUpdate.returnPrice || 0) * 100) / 100;
      totalAmount = Math.round((totalAmount + itemTotal) * 100) / 100;

      const mapKey = `${itemCode}-${condition}`;
      if (aggregatedItemsMap.has(mapKey)) {
        const existing = aggregatedItemsMap.get(mapKey);
        existing.quantity += dispatchQty;
        existing.returnTotal = Math.round((existing.returnTotal + itemTotal) * 100) / 100;
      } else {
        aggregatedItemsMap.set(mapKey, {
          productId: itemToUpdate.productId,
          itemCode: itemToUpdate.itemCode,
          itemName: itemToUpdate.itemName,
          quantity: dispatchQty,
          returnPrice: itemToUpdate.returnPrice,
          returnTotal: itemTotal,
          condition: itemToUpdate.condition,
          originalInvoiceNo: itemToUpdate.originalInvoiceNo || retDoc.invoiceNo,
          reason: itemToUpdate.reason
        });
      }

      // Check if all items in this parent return document are now dispatched
      const allDispatched = retDoc.items.every((item) => item.status === "dispatched");
      if (allDispatched) {
        retDoc.status = "dispatched";
        retDoc.supplierInvoiceNo = supplierInvoiceNo;
        retDoc.dispatchedAt = new Date();
      }

      // Save the updated return document
      await retDoc.save();
    }

    const itemsToSave = Array.from(aggregatedItemsMap.values());

    if (itemsToSave.length === 0) {
      return res.status(400).json({ message: "No items were eligible for dispatch" });
    }

    // Create Supplier Return Record
    const now = new Date();
    const reportingMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const supplierReturnRecord = await SupplierReturn.create({
      supplierInvoiceNo,
      supplierName,
      reportingMonth,
      status: "dispatched",
      dispatchedBy: userId,
      transportRef: transportRef ? String(transportRef).trim() : undefined,
      settlementNotes: settlementNotes ? String(settlementNotes).trim() : undefined,
      items: itemsToSave,
      totalAmount,
      dispatchedAt: now
    });

    // Populate the cashier/user info for the response
    const populated = await SupplierReturn.findById(supplierReturnRecord._id)
      .populate("dispatchedBy", "name");

    res.status(201).json(populated);
  } catch (err) {
    res.status(500).json({ message: err.message || "Failed to dispatch returns to supplier" });
  }
};

/**
 * Create an independent customer return against an existing invoice.
 * POST /api/returns
 * Body: { customerId, invoiceNo, items: [{ productId, itemCode, itemName, quantity, returnPrice, condition, reason }] }
 */
exports.createCustomerReturn = async (req, res) => {
  try {
    const { customerId, invoiceNo, items } = req.body;

    if (!customerId) {
      return res.status(400).json({ message: "Customer ID is required." });
    }
    if (!invoiceNo) {
      return res.status(400).json({ message: "Original Invoice Number is required." });
    }
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "At least one return item is required." });
    }

    // Require active trip for reps
    let activeTrip = null;
    if (req.user?.role === "rep") {
      activeTrip = await TripSession.findOne({
        status: "active",
        $or: [{ rep: req.user._id }, { salesRep: req.user._id }]
      });
      if (!activeTrip) {
        return res.status(400).json({
          message: "An active route trip session is required to record customer returns."
        });
      }
    } else {
      activeTrip = await TripSession.findOne({
        status: "active"
      });
    }

    const customer = await Customer.findById(customerId);
    if (!customer) {
      return res.status(404).json({ message: "Customer not found." });
    }

    const sale = await Sale.findOne({
      invoiceNo: invoiceNo.trim(),
      status: { $ne: "cancelled" }
    });
    if (!sale) {
      return res.status(404).json({ message: `Invoice "${invoiceNo}" not found or has been cancelled.` });
    }

    if (sale.customer && sale.customer.toString() !== customer._id.toString()) {
      return res.status(400).json({ message: "The selected invoice does not belong to this customer." });
    }

    // Fetch existing non-voided returns for this invoice to calculate previously returned quantities
    const existingReturns = await Return.find({
      invoiceNo: sale.invoiceNo,
      collectionStatus: { $ne: "voided" }
    });
    const returnQtyMap = {};
    existingReturns.forEach((ret) => {
      (ret.items || []).forEach((it) => {
        returnQtyMap[it.itemCode] = (returnQtyMap[it.itemCode] || 0) + it.quantity;
      });
    });

    const validatedItems = [];
    let totalReturnAmount = 0;

    for (const item of items) {
      const qty = Number(item.quantity);
      if (isNaN(qty) || qty <= 0) {
        return res.status(400).json({ message: `Invalid quantity for item ${item.itemName || item.itemCode}.` });
      }

      // Check item in original sale
      const originalSaleItem = (sale.items || []).find(
        (si) =>
          si.itemCode === item.itemCode ||
          (item.productId && si.product?.toString() === item.productId.toString())
      );

      if (!originalSaleItem) {
        return res.status(400).json({
          message: `Item ${item.itemName || item.itemCode} was not part of original invoice ${invoiceNo}.`
        });
      }

      const alreadyReturnedQty = returnQtyMap[item.itemCode] || 0;
      const eligibleQty = Math.max(0, originalSaleItem.quantity - alreadyReturnedQty);

      if (qty > eligibleQty) {
        return res.status(400).json({
          message: `Return quantity (${qty}) for "${item.itemName || item.itemCode}" exceeds remaining eligible quantity (${eligibleQty}).`
        });
      }

      const price = Number(item.returnPrice) > 0 ? Number(item.returnPrice) : originalSaleItem.sellingPrice;
      if (isNaN(price) || price <= 0) {
        return res.status(400).json({ message: `Invalid return unit price for item ${item.itemName || item.itemCode}.` });
      }

      if (price > originalSaleItem.sellingPrice) {
        return res.status(400).json({
          message: `Return unit price (Rs. ${price.toFixed(2)}) for "${item.itemName || item.itemCode}" cannot exceed original invoiced selling price (Rs. ${originalSaleItem.sellingPrice.toFixed(2)}).`
        });
      }

      const lineReturnTotal = Math.round(qty * price * 100) / 100;
      totalReturnAmount += lineReturnTotal;

      const condition = ["resellable", "damaged", "expired"].includes(item.condition)
        ? item.condition
        : "resellable";

      validatedItems.push({
        productId: originalSaleItem.product || item.productId,
        itemCode: item.itemCode,
        itemName: item.itemName || originalSaleItem.itemName,
        quantity: qty,
        returnPrice: price,
        returnTotal: lineReturnTotal,
        condition,
        reason: item.reason ? String(item.reason).trim() : "",
        originalInvoiceNo: sale.invoiceNo,
        status: "pending",
        inspectionStatus: "pending_inspection",
        approvedResellableQty: 0,
        rejectedQty: 0
      });

      // Update in-memory map to prevent exceeding in same payload with duplicate items
      returnQtyMap[item.itemCode] = alreadyReturnedQty + qty;
    }

    // Warehouse Return Inspection Policy:
    // Do NOT immediately add to Product.totalStock or create a sellable StockBatch.
    // Stock will enter 'pending_inspection' and only be restored when physically
    // reviewed and approved by a Manager/Admin at the warehouse.

    // Financial adjustment:
    // 1. Adjust customer's outstandingBalance if they have one
    if (customer.outstandingBalance && customer.outstandingBalance > 0) {
      customer.outstandingBalance = Math.max(0, customer.outstandingBalance - totalReturnAmount);
      await customer.save();
    }

    // 2. Adjust original sale's dueAmount if it had an unpaid due amount
    if (sale.dueAmount && sale.dueAmount > 0) {
      const deduction = Math.min(sale.dueAmount, totalReturnAmount);
      sale.dueAmount = Math.max(0, sale.dueAmount - deduction);
      if (sale.dueAmount === 0 && sale.paidAmount > 0) {
        sale.paymentStatus = "paid";
      }
      await sale.save();
    }

    // Create Return record in pending_inspection status
    const newReturn = await Return.create({
      saleId: sale._id,
      invoiceNo: sale.invoiceNo,
      customer: customer._id,
      cashier: req.user._id,
      tripId: activeTrip?._id,
      returnSource: "direct",
      collectionStatus: "collected",
      collectedAt: new Date(),
      items: validatedItems,
      returnTotal: Math.round(totalReturnAmount * 100) / 100,
      status: "pending",
      handoverStatus: "pending_handover",
      inspectionStatus: "pending_inspection",
      financialAdjustmentRef: sale.invoiceNo,
      financialAdjustmentStatus: "applied",
      createdBy: req.user._id
    });

    const populated = await Return.findById(newReturn._id)
      .populate("customer", "name phone address customerType")
      .populate("cashier", "name")
      .populate("tripId", "tripNo route");

    return res.status(201).json(populated);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to record customer return" });
  }
};

/**
 * Get eligible invoices for returns for a specific customer.
 * GET /api/returns/eligible-invoices/:customerId
 */
exports.getEligibleInvoices = async (req, res) => {
  try {
    const { customerId } = req.params;
    const sales = await Sale.find({
      customer: customerId,
      status: { $ne: "cancelled" }
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .populate("items.product", "currentSellingPrice");

    const eligibleInvoices = [];

    for (const sale of sales) {
      const returnsForSale = await Return.find({
        invoiceNo: sale.invoiceNo,
        collectionStatus: { $ne: "voided" }
      });
      const returnQtyMap = {};
      returnsForSale.forEach((ret) => {
        (ret.items || []).forEach((it) => {
          returnQtyMap[it.itemCode] = (returnQtyMap[it.itemCode] || 0) + it.quantity;
        });
      });

      const eligibleItems = [];
      (sale.items || []).forEach((item) => {
        const returnedQty = returnQtyMap[item.itemCode] || 0;
        const availableQty = Math.max(0, item.quantity - returnedQty);
        if (availableQty > 0) {
          const productId = item.product?._id || item.product;
          const currentSellingPrice =
            typeof item.product === "object" && item.product?.currentSellingPrice !== undefined
              ? item.product.currentSellingPrice
              : item.sellingPrice;
          eligibleItems.push({
            productId,
            itemCode: item.itemCode,
            itemName: item.itemName,
            soldQty: item.quantity,
            alreadyReturnedQty: returnedQty,
            eligibleQty: availableQty,
            returnPrice: item.sellingPrice,
            currentSellingPrice
          });
        }
      });

      if (eligibleItems.length > 0) {
        eligibleInvoices.push({
          _id: sale._id,
          invoiceNo: sale.invoiceNo,
          createdAt: sale.createdAt,
          netTotal: sale.netTotal,
          paymentStatus: sale.paymentStatus,
          dueAmount: sale.dueAmount,
          items: eligibleItems
        });
      }
    }

    return res.json(eligibleInvoices);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to fetch eligible invoices" });
  }
};

/**
 * Authoritative Single Source of Truth for Active Trip Returns
 * GET /api/trips/active/returns
 * GET /api/returns/active-trip
 */
exports.getActiveTripReturns = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.status(401).json({ message: "Authentication required." });
    }

    // 1. Resolve authoritative Active Trip for the authenticated user
    let activeTrip = null;
    if (req.user.role === "rep") {
      activeTrip = await TripSession.findOne({
        status: "active",
        $or: [{ rep: userId }, { salesRep: userId }]
      });
    } else {
      if (req.query.tripId) {
        activeTrip = await TripSession.findById(req.query.tripId);
      } else {
        activeTrip = await TripSession.findOne({ status: "active" });
      }
    }

    // 2. If NO active trip exists: return clean null-trip contract (NEVER fail or crash)
    if (!activeTrip) {
      return res.json({
        hasActiveTrip: false,
        trip: null,
        tripId: null,
        summary: {
          collectedUnits: 0,
          totalReturnValue: 0,
          pendingHandoverUnits: 0,
          handedOverUnits: 0,
          conditionBreakdown: {
            resellable: 0,
            damaged: 0,
            expired: 0
          },
          statusBreakdown: {
            pendingInspection: 0,
            approved: 0,
            rejected: 0,
            dispatched: 0
          }
        },
        returns: []
      });
    }

    // 3. Resolve all related sales and orders for this trip session to guarantee provenance
    const tripSales = await Sale.find({ tripId: activeTrip._id }).select("_id orderId");
    const tripSaleIds = tripSales.map((s) => s._id);
    const tripOrderIds = tripSales.map((s) => s.orderId).filter(Boolean);
    const bookedOrderIds = Array.isArray(activeTrip.ordersBooked) ? activeTrip.ordersBooked : [];
    const allTripOrderIds = Array.from(new Set([...tripOrderIds.map(String), ...bookedOrderIds.map(String)]));

    // 4. Construct authoritative MongoDB filter
    const tripConditions = [{ tripId: activeTrip._id }];
    if (tripSaleIds.length > 0) tripConditions.push({ saleId: { $in: tripSaleIds } });
    if (allTripOrderIds.length > 0) tripConditions.push({ orderId: { $in: allTripOrderIds } });

    const filter = {
      $and: [
        { $or: tripConditions },
        { collectionStatus: { $ne: "voided" } },
        { status: { $ne: "voided" } }
      ]
    };

    if (req.user.role === "rep") {
      filter.$and.push({
        $or: [
          { cashier: userId },
          { cashier: { $exists: false } },
          { cashier: null }
        ]
      });
    }

    // 5. Query matching returns populated with customer, product, and order details
    const returnsDocs = await Return.find(filter)
      .sort({ createdAt: -1 })
      .populate("customer", "name phone address customerType code")
      .populate("cashier", "name")
      .populate("tripId", "tripNo route")
      .populate("orderId", "orderNo orderStatus netTotal")
      .populate({
        path: "saleId",
        select: "invoiceNo orderId tripId netTotal",
        populate: { path: "orderId", select: "orderNo orderStatus" }
      })
      .populate("inspectedBy", "name")
      .populate("warehouseReceivedBy", "name")
      .populate("items.productId", "displayName itemCode supplier currentBillingPrice currentSellingPrice");

    // 6. Normalize and deduplicate by Return ID
    const uniqueReturnsMap = new Map();
    let totalUnits = 0;
    let totalValue = 0;
    let pendingHandoverUnits = 0;
    let handedOverUnits = 0;
    const conditionBreakdown = { resellable: 0, damaged: 0, expired: 0 };
    const statusBreakdown = { pendingInspection: 0, approved: 0, rejected: 0, dispatched: 0 };

    for (const doc of returnsDocs) {
      const ret = doc.toObject();
      const retIdStr = ret._id.toString();
      if (uniqueReturnsMap.has(retIdStr)) continue;

      if (!ret.tripId) ret.tripId = activeTrip._id;
      if (!ret.orderNo) {
        ret.orderNo = ret.orderId?.orderNo || ret.saleId?.orderId?.orderNo;
      }
      if (!ret.orderId && ret.saleId?.orderId) {
        ret.orderId = ret.saleId.orderId;
      }
      if (!ret.returnSource) {
        ret.returnSource = ret.orderId && !ret.saleId ? "booking" : (ret.saleId ? "delivery" : "direct");
      }
      if (!ret.collectionStatus) {
        ret.collectionStatus = "collected";
      }

      const slipTotal = Number(ret.returnTotal) || 0;
      totalValue += slipTotal;

      let slipUnits = 0;
      (ret.items || []).forEach((item) => {
        const qty = Number(item.quantity) || 0;
        slipUnits += qty;

        if (item.condition === "damaged") {
          conditionBreakdown.damaged += qty;
        } else if (item.condition === "expired") {
          conditionBreakdown.expired += qty;
        } else {
          conditionBreakdown.resellable += qty;
        }

        const itemDispatched = item.status === "dispatched" || ret.status === "dispatched";
        const itemInspStatus = item.inspectionStatus || ret.inspectionStatus || "pending_inspection";
        if (itemDispatched) {
          statusBreakdown.dispatched += qty;
        } else if (itemInspStatus === "approved") {
          statusBreakdown.approved += qty;
        } else if (itemInspStatus === "rejected") {
          statusBreakdown.rejected += qty;
        } else if (itemInspStatus === "partially_approved") {
          statusBreakdown.approved += Number(item.approvedResellableQty || 0);
          statusBreakdown.rejected += Number(item.rejectedQty || 0);
          const remaining = Math.max(
            0,
            qty - Number(item.approvedResellableQty || 0) - Number(item.rejectedQty || 0)
          );
          statusBreakdown.pendingInspection += remaining;
        } else {
          statusBreakdown.pendingInspection += qty;
        }
      });
      totalUnits += slipUnits;

      if (ret.handoverStatus === "received") {
        handedOverUnits += slipUnits;
      } else {
        pendingHandoverUnits += slipUnits;
      }

      const firstItem = ret.items?.[0] || {};
      ret.id = ret._id;
      ret.source = ret.returnSource;
      ret.warehouseStatus = ret.handoverStatus || "pending_handover";
      ret.itemCode = firstItem.itemCode || (ret.items?.length > 1 ? `${ret.items.length} Items` : "N/A");
      ret.productName = firstItem.itemName || firstItem.productName || firstItem.productId?.displayName || "Returned Product";
      ret.quantity = slipUnits;
      ret.returnUnitPrice = firstItem.returnPrice || (slipUnits > 0 ? slipTotal / slipUnits : 0);

      uniqueReturnsMap.set(retIdStr, ret);
    }

    const normalizedReturns = Array.from(uniqueReturnsMap.values());

    return res.json({
      hasActiveTrip: true,
      trip: {
        id: activeTrip._id,
        tripNo: activeTrip.tripNo,
        route: activeTrip.route
      },
      tripId: activeTrip.tripNo,
      summary: {
        collectedUnits: totalUnits,
        totalReturnValue: Math.round(totalValue * 100) / 100,
        pendingHandoverUnits,
        handedOverUnits,
        conditionBreakdown,
        statusBreakdown
      },
      returns: normalizedReturns
    });
  } catch (err) {
    return res.status(500).json({
      message: err.message || "Failed to retrieve active trip returns."
    });
  }
};

/**
 * List returns with filters (for rep history or manager view)
 * GET /api/returns
 */
exports.getCustomerReturns = async (req, res) => {
  try {
    const {
      customerId,
      condition,
      status,
      startDate,
      endDate,
      invoiceNo,
      orderNo,
      source,
      returnSource,
      tripId,
      handoverStatus,
      inspectionStatus,
      search,
      allReps
    } = req.query;

    let repActiveTrip = null;
    if (req.user?.role === "rep") {
      repActiveTrip = await TripSession.findOne({
        status: "active",
        $or: [{ rep: req.user._id }, { salesRep: req.user._id }]
      });

      if (!repActiveTrip) {
        return res.json([]);
      }

      if (tripId && tripId.toString() !== repActiveTrip._id.toString()) {
        return res.status(403).json({
          message: "Unauthorized: Sales Representatives can only access returns from their currently active trip."
        });
      }
    }

    const filter = {
      collectionStatus: { $ne: "voided" }
    };
    if (customerId) filter.customer = customerId;
    if (invoiceNo) filter.invoiceNo = new RegExp(invoiceNo, "i");
    if (orderNo) filter.orderNo = new RegExp(orderNo, "i");
    if (status) filter.status = status;
    if (condition && condition !== "all") filter["items.condition"] = condition;
    if (handoverStatus && handoverStatus !== "all") filter.handoverStatus = handoverStatus;
    if (inspectionStatus && inspectionStatus !== "all") filter.inspectionStatus = inspectionStatus;

    const baseConditions = [];
    const effectiveTripId = repActiveTrip ? repActiveTrip._id : tripId;

    if (effectiveTripId) {
      const tripSales = await Sale.find({ tripId: effectiveTripId }).select("_id orderId");
      const tripSaleIds = tripSales.map((s) => s._id);
      const tripOrderIds = tripSales.map((s) => s.orderId).filter(Boolean);
      const bookedOrderIds = repActiveTrip && Array.isArray(repActiveTrip.ordersBooked) ? repActiveTrip.ordersBooked : [];
      const allTripOrderIds = Array.from(new Set([...tripOrderIds.map(String), ...bookedOrderIds.map(String)]));

      const tripConditions = [{ tripId: effectiveTripId }];
      if (tripSaleIds.length > 0) tripConditions.push({ saleId: { $in: tripSaleIds } });
      if (allTripOrderIds.length > 0) tripConditions.push({ orderId: { $in: allTripOrderIds } });

      baseConditions.push({ $or: tripConditions });

      if (req.user?.role === "rep") {
        baseConditions.push({
          $or: [
            { cashier: req.user._id },
            { cashier: { $exists: false } },
            { cashier: null }
          ]
        });
      }
    } else if (allReps !== "true" && req.query.cashier) {
      filter.cashier = req.query.cashier;
    }

    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate);
      if (endDate) {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = end;
      }
    }

    if (search) {
      const regex = new RegExp(search, "i");
      baseConditions.push({
        $or: [
          { invoiceNo: regex },
          { orderNo: regex },
          { "items.itemCode": regex },
          { "items.itemName": regex }
        ]
      });
    }

    if (baseConditions.length > 0) {
      filter.$and = baseConditions;
    }

    const returns = await Return.find(filter)
      .sort({ createdAt: -1 })
      .populate("customer", "name phone address customerType code")
      .populate("cashier", "name")
      .populate("tripId", "tripNo route")
      .populate("orderId", "orderNo orderStatus netTotal")
      .populate({
        path: "saleId",
        select: "invoiceNo orderId tripId netTotal",
        populate: { path: "orderId", select: "orderNo orderStatus" }
      })
      .populate("inspectedBy", "name")
      .populate("warehouseReceivedBy", "name")
      .populate("items.productId", "displayName itemCode supplier currentBillingPrice currentSellingPrice");

    let normalizedReturns = returns.map((doc) => {
      const ret = doc.toObject();
      if (!ret.orderId && ret.saleId?.orderId) ret.orderId = ret.saleId.orderId;
      if (!ret.orderNo) ret.orderNo = ret.orderId?.orderNo || ret.saleId?.orderId?.orderNo;
      if (!ret.returnSource) {
        ret.returnSource = ret.orderId && !ret.saleId ? "booking" : (ret.saleId ? "delivery" : "direct");
      }
      if (!ret.collectionStatus) ret.collectionStatus = "collected";
      ret.id = ret._id;
      ret.source = ret.returnSource;
      ret.warehouseStatus = ret.handoverStatus || "pending_handover";
      return ret;
    });

    const targetSource = returnSource || source;
    if (targetSource && targetSource !== "all") {
      normalizedReturns = normalizedReturns.filter((r) => r.returnSource === targetSource);
    }

    return res.json(normalizedReturns);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to fetch customer returns" });
  }
};

/**
 * Get all customer returns pending warehouse inspection.
 * GET /api/returns/pending-inspection
 */
exports.getPendingInspectionReturns = async (req, res) => {
  try {
    const filter = {
      collectionStatus: { $ne: "voided" },
      $or: [
        { inspectionStatus: "pending_inspection" },
        { inspectionStatus: { $exists: false } },
        { "items.inspectionStatus": "pending_inspection" }
      ]
    };

    if (req.query.tripId) {
      filter.tripId = req.query.tripId;
    }

    const returns = await Return.find(filter)
      .sort({ createdAt: -1 })
      .populate("customer", "name code phone")
      .populate("cashier", "name")
      .populate("tripId", "tripNo route")
      .populate("items.productId", "displayName itemCode supplier totalStock");

    return res.json(returns);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to fetch pending inspections" });
  }
};

/**
 * Warehouse Inspection of Customer Returns.
 * POST /api/returns/:id/inspect
 * Restricted to Manager / Admin.
 * Body: {
 *   inspections: [
 *     { itemCode: string, approvedResellableQty: number, rejectedQty: number, rejectionReason?: string }
 *   ],
 *   inspectionNotes?: string
 * }
 */
exports.inspectReturn = async (req, res) => {
  try {
    if (!["manager", "admin"].includes(req.user?.role)) {
      return res.status(403).json({ message: "Only managers or admins can perform warehouse return inspections." });
    }

    const { id } = req.params;
    const { inspections, inspectionNotes } = req.body;

    if (!inspections || !Array.isArray(inspections) || inspections.length === 0) {
      return res.status(400).json({ message: "Inspections list is required." });
    }

    const returnDoc = await Return.findById(id);
    if (!returnDoc) {
      return res.status(404).json({ message: "Return record not found." });
    }

    if (returnDoc.collectionStatus === "voided") {
      return res.status(400).json({ message: "This return record has been voided and cannot be inspected." });
    }

    if (returnDoc.inspectionStatus === "approved" || returnDoc.inspectionStatus === "rejected") {
      return res.status(400).json({ message: "This return document has already been fully inspected and finalized." });
    }

    let newlyApprovedTotalQty = 0;
    const stockBatchesCreated = [];

    for (const insp of inspections) {
      const { itemCode, condition, approvedResellableQty = 0, rejectedQty = 0, rejectionReason } = insp;
      const targetItem =
        (condition
          ? returnDoc.items.find(
              (it) =>
                it.itemCode === itemCode &&
                it.condition === condition &&
                (!it.inspectionStatus || it.inspectionStatus === "pending_inspection")
            ) || returnDoc.items.find((it) => it.itemCode === itemCode && it.condition === condition)
          : returnDoc.items.find(
              (it) =>
                it.itemCode === itemCode &&
                (!it.inspectionStatus || it.inspectionStatus === "pending_inspection")
            ) || returnDoc.items.find((it) => it.itemCode === itemCode));

      if (!targetItem) {
        return res.status(400).json({ message: `Item with code "${itemCode}" not found in return ${returnDoc.invoiceNo}.` });
      }

      // Safeguard against double approval
      if (targetItem.inspectionStatus !== "pending_inspection" && targetItem.inspectionStatus !== undefined) {
        return res.status(400).json({
          message: `Item "${itemCode}" has already been inspected (status: ${targetItem.inspectionStatus}).`
        });
      }

      const approvedQty = Number(approvedResellableQty);
      const rejQty = Number(rejectedQty);

      if (isNaN(approvedQty) || approvedQty < 0 || isNaN(rejQty) || rejQty < 0) {
        return res.status(400).json({ message: `Approved and rejected quantities must be non-negative numbers for item ${itemCode}.` });
      }

      if (approvedQty + rejQty > targetItem.quantity) {
        return res.status(400).json({
          message: `Total inspected quantity (${approvedQty + rejQty}) cannot exceed returned quantity (${targetItem.quantity}) for item ${itemCode}.`
        });
      }

      targetItem.approvedResellableQty = approvedQty;
      targetItem.rejectedQty = rejQty;
      targetItem.rejectionReason = rejectionReason ? String(rejectionReason).trim() : "";
      targetItem.inspectedAt = new Date();
      targetItem.inspectedBy = req.user._id;

      if (approvedQty > 0) {
        targetItem.inspectionStatus = "approved";
        newlyApprovedTotalQty += approvedQty;

        // Restore sellable inventory ONLY for the confirmed approved resellable quantity
        const product = await Product.findById(targetItem.productId);
        if (product) {
          product.totalStock += approvedQty;
          await product.save();

          const batch = await StockBatch.create({
            productId: product._id,
            batchNo: `R-INSP-${Date.now()}-${targetItem.itemCode}`,
            billingPrice: targetItem.returnPrice,
            sellingPrice: product.currentSellingPrice,
            quantity: approvedQty,
            remainingQty: approvedQty,
            receivedDate: new Date(),
            createdBy: req.user._id
          });

          targetItem.stockBatchId = batch._id;
          stockBatchesCreated.push(batch);
        }
      } else {
        targetItem.inspectionStatus = "rejected";
      }
    }

    // Evaluate overall return document inspection status
    const allInspected = returnDoc.items.every((it) => it.inspectionStatus && it.inspectionStatus !== "pending_inspection");
    const anyApproved = returnDoc.items.some((it) => (it.approvedResellableQty || 0) > 0);
    const anyRejected = returnDoc.items.some((it) => (it.rejectedQty || 0) > 0 || it.inspectionStatus === "rejected");

    if (allInspected) {
      if (anyApproved && anyRejected) {
        returnDoc.inspectionStatus = "partially_approved";
      } else if (anyApproved) {
        returnDoc.inspectionStatus = "approved";
      } else {
        returnDoc.inspectionStatus = "rejected";
      }
    } else {
      returnDoc.inspectionStatus = anyApproved ? "partially_approved" : "pending_inspection";
    }

    returnDoc.inspectedBy = req.user._id;
    returnDoc.inspectedAt = new Date();
    returnDoc.inspectionNotes = inspectionNotes ? String(inspectionNotes).trim() : "";
    returnDoc.handoverStatus = "received";
    if (!returnDoc.warehouseReceivedAt) returnDoc.warehouseReceivedAt = new Date();
    if (!returnDoc.warehouseReceivedBy) returnDoc.warehouseReceivedBy = req.user._id;

    await returnDoc.save();

    const populated = await Return.findById(returnDoc._id)
      .populate("customer", "name code phone")
      .populate("cashier", "name")
      .populate("inspectedBy", "name")
      .populate("items.productId", "displayName itemCode supplier totalStock")
      .populate("tripId", "tripNo route");

    return res.json({
      message: "Warehouse return inspection successfully recorded.",
      returnRecord: populated,
      newlyApprovedTotalQty,
      batchesCreatedCount: stockBatchesCreated.length
    });
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to record return inspection" });
  }
};

/**
 * Get history of inspected returns.
 * GET /api/returns/inspections
 */
exports.getInspectionHistory = async (req, res) => {
  try {
    const filter = {
      collectionStatus: { $ne: "voided" },
      inspectionStatus: { $in: ["approved", "partially_approved", "rejected"] }
    };

    const returns = await Return.find(filter)
      .sort({ inspectedAt: -1, updatedAt: -1 })
      .populate("customer", "name code phone")
      .populate("cashier", "name")
      .populate("inspectedBy", "name")
      .populate("tripId", "tripNo route")
      .populate("items.productId", "displayName itemCode supplier");

    return res.json(returns);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to fetch inspection history" });
  }
};

/**
 * Returns Summary Metrics
 * GET /api/returns/summary
 * Query: period ('today' | 'trip' | 'month' | 'custom'), tripId, startDate, endDate, month
 */
exports.getReturnsSummary = async (req, res) => {
  try {
    const { period, tripId, startDate, endDate, month } = req.query;
    const filter = {
      collectionStatus: { $ne: "voided" }
    };

    if (req.user?.role === "rep") {
      const repActiveTrip = await TripSession.findOne({
        status: "active",
        $or: [{ rep: req.user._id }, { salesRep: req.user._id }]
      });

      if (!repActiveTrip) {
        return res.json({
          collectedUnits: 0,
          totalReturnValue: 0,
          pendingInspectionUnits: 0,
          pendingDispatchUnits: 0,
          dispatchedUnits: 0
        });
      }

      const tripSales = await Sale.find({ tripId: repActiveTrip._id }).select("_id orderId");
      const tripSaleIds = tripSales.map((s) => s._id);
      const tripOrderIds = tripSales.map((s) => s.orderId).filter(Boolean);
      const bookedOrderIds = Array.isArray(repActiveTrip.ordersBooked) ? repActiveTrip.ordersBooked : [];
      const allTripOrderIds = Array.from(new Set([...tripOrderIds.map(String), ...bookedOrderIds.map(String)]));

      const tripConditions = [{ tripId: repActiveTrip._id }];
      if (tripSaleIds.length > 0) tripConditions.push({ saleId: { $in: tripSaleIds } });
      if (allTripOrderIds.length > 0) tripConditions.push({ orderId: { $in: allTripOrderIds } });

      filter.$and = [
        { $or: tripConditions },
        {
          $or: [
            { cashier: req.user._id },
            { cashier: { $exists: false } },
            { cashier: null }
          ]
        },
        { collectionStatus: { $ne: "voided" } },
        { status: { $ne: "voided" } }
      ];
    } else {
      if (tripId) {
        const tripSales = await Sale.find({ tripId }).select("_id orderId");
        const tripSaleIds = tripSales.map((s) => s._id);
        const tripOrderIds = tripSales.map((s) => s.orderId).filter(Boolean);
        const tripConditions = [{ tripId }];
        if (tripSaleIds.length > 0) tripConditions.push({ saleId: { $in: tripSaleIds } });
        if (tripOrderIds.length > 0) tripConditions.push({ orderId: { $in: tripOrderIds } });
        filter.$or = tripConditions;
      } else if (period === "trip") {
        const activeTrip = await TripSession.findOne({
          status: "active"
        });
        if (activeTrip) {
          const tripSales = await Sale.find({ tripId: activeTrip._id }).select("_id orderId");
          const tripSaleIds = tripSales.map((s) => s._id);
          const tripConditions = [{ tripId: activeTrip._id }];
          if (tripSaleIds.length > 0) tripConditions.push({ saleId: { $in: tripSaleIds } });
          filter.$or = tripConditions;
        } else {
          return res.json({
            collectedUnits: 0,
            totalReturnValue: 0,
            pendingInspectionUnits: 0,
            pendingDispatchUnits: 0,
            dispatchedUnits: 0
          });
        }
      } else if (period === "today") {
        const startOfDay = new Date();
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date();
        endOfDay.setHours(23, 59, 59, 999);
        filter.createdAt = { $gte: startOfDay, $lte: endOfDay };
      } else if (period === "month" || month) {
        const targetMonth = month || new Date().toISOString().slice(0, 7); // e.g. "2026-11"
        const [year, m] = targetMonth.split("-").map(Number);
        const startOfMonth = new Date(year, m - 1, 1, 0, 0, 0, 0);
        const endOfMonth = new Date(year, m, 0, 23, 59, 59, 999);
        filter.createdAt = { $gte: startOfMonth, $lte: endOfMonth };
      } else if (startDate || endDate) {
        filter.createdAt = {};
        if (startDate) filter.createdAt.$gte = new Date(startDate);
        if (endDate) {
          const end = new Date(endDate);
          end.setHours(23, 59, 59, 999);
          filter.createdAt.$lte = end;
        }
      }
    }

    const returns = await Return.find(filter).populate("items.productId", "supplier");

    let collectedUnits = 0;
    let totalReturnValue = 0;
    let pendingInspectionUnits = 0;
    let pendingDispatchUnits = 0;
    let dispatchedUnits = 0;

    returns.forEach((ret) => {
      totalReturnValue += ret.returnTotal || 0;
      (ret.items || []).forEach((item) => {
        const qty = item.quantity || 0;
        collectedUnits += qty;

        if (item.status === "dispatched") {
          dispatchedUnits += qty;
        } else {
          if (!item.inspectionStatus || item.inspectionStatus === "pending_inspection") {
            pendingInspectionUnits += qty;
          } else {
            pendingDispatchUnits += qty;
          }
        }
      });
    });

    return res.json({
      collectedUnits,
      totalReturnValue: Math.round(totalReturnValue * 100) / 100,
      pendingInspectionUnits,
      pendingDispatchUnits,
      dispatchedUnits
    });
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to calculate returns summary" });
  }
};

/**
 * Monthly Supplier Return Summary
 * GET /api/returns/monthly-supplier-summary
 * Query: month ('YYYY-MM', default: current month)
 */
exports.getMonthlySupplierSummary = async (req, res) => {
  try {
    const targetMonth = req.query.month || new Date().toISOString().slice(0, 7);
    const [year, m] = targetMonth.split("-").map(Number);
    const startOfMonth = new Date(year, m - 1, 1, 0, 0, 0, 0);
    const endOfMonth = new Date(year, m, 0, 23, 59, 59, 999);

    // 1. Fetch all non-voided returns created in this month
    const monthlyReturns = await Return.find({
      collectionStatus: { $ne: "voided" },
      createdAt: { $gte: startOfMonth, $lte: endOfMonth }
    })
      .populate("customer", "name code")
      .populate("cashier", "name")
      .populate("items.productId", "displayName itemCode supplier currentBillingPrice currentSellingPrice");

    // 2. Fetch SupplierReturn dispatches for this month
    const dispatches = await SupplierReturn.find({
      $or: [
        { reportingMonth: targetMonth },
        { dispatchedAt: { $gte: startOfMonth, $lte: endOfMonth } }
      ]
    }).populate("dispatchedBy", "name");

    // Standard suppliers
    const supplierMap = new Map();
    ["Ruhunu Foods", "Gajamuthu Foods"].forEach((supName) => {
      supplierMap.set(supName, {
        supplierName: supName,
        totalUnits: 0,
        totalValue: 0,
        statusCounts: {
          readyForDispatchUnits: 0,
          dispatchedUnits: 0,
          settledUnits: 0,
          pendingInspectionUnits: 0
        },
        productsMap: new Map(),
        dispatches: []
      });
    });

    // Process customer returns into supplier groupings
    monthlyReturns.forEach((ret) => {
      (ret.items || []).forEach((item) => {
        const prod = item.productId || {};
        const supplierName = prod.supplier || "Ruhunu Foods";

        if (!supplierMap.has(supplierName)) {
          supplierMap.set(supplierName, {
            supplierName,
            totalUnits: 0,
            totalValue: 0,
            statusCounts: {
              readyForDispatchUnits: 0,
              dispatchedUnits: 0,
              settledUnits: 0,
              pendingInspectionUnits: 0
            },
            productsMap: new Map(),
            dispatches: []
          });
        }

        const supData = supplierMap.get(supplierName);
        const qty = item.quantity || 0;
        const lineTotal = item.returnTotal || (qty * (item.returnPrice || 0));

        supData.totalUnits += qty;
        supData.totalValue += lineTotal;

        // Categorize status
        if (item.status === "dispatched") {
          supData.statusCounts.dispatchedUnits += qty;
        } else if (!item.inspectionStatus || item.inspectionStatus === "pending_inspection") {
          supData.statusCounts.pendingInspectionUnits += qty;
        } else if (item.inspectionStatus === "approved" || item.condition !== "resellable") {
          supData.statusCounts.readyForDispatchUnits += qty;
        } else {
          supData.statusCounts.readyForDispatchUnits += qty;
        }

        // Product rollup
        const pKey = item.itemCode || prod.itemCode || "UNKNOWN";
        if (!supData.productsMap.has(pKey)) {
          supData.productsMap.set(pKey, {
            itemCode: pKey,
            itemName: item.itemName || prod.displayName || pKey,
            productId: prod._id,
            supplier: supplierName,
            billingPrice: item.returnPrice || prod.currentBillingPrice || 0,
            collectedQty: 0,
            approvedQty: 0,
            rejectedQty: 0,
            resellableQty: 0,
            damagedQty: 0,
            expiredQty: 0,
            totalValue: 0,
            inspectionStatus: item.inspectionStatus || "pending_inspection",
            handoverStatus: ret.handoverStatus || item.handoverStatus || "pending_handover",
            status: item.status || "pending"
          });
        }

        const pItem = supData.productsMap.get(pKey);
        pItem.collectedQty += qty;
        pItem.totalValue += lineTotal;
        pItem.approvedQty += (item.approvedResellableQty || 0);
        pItem.rejectedQty += (item.rejectedQty || 0);

        if (item.condition === "resellable") pItem.resellableQty += qty;
        else if (item.condition === "damaged") pItem.damagedQty += qty;
        else if (item.condition === "expired") pItem.expiredQty += qty;
      });
    });

    // Map dispatches to suppliers
    dispatches.forEach((disp) => {
      const supName = disp.supplierName || "Ruhunu Foods";
      if (!supplierMap.has(supName)) {
        supplierMap.set(supName, {
          supplierName: supName,
          totalUnits: 0,
          totalValue: 0,
          statusCounts: {
            readyForDispatchUnits: 0,
            dispatchedUnits: 0,
            settledUnits: 0,
            pendingInspectionUnits: 0
          },
          productsMap: new Map(),
          dispatches: []
        });
      }
      const supData = supplierMap.get(supName);

      if (disp.status === "settled" || disp.status === "acknowledged") {
        const dUnits = (disp.items || []).reduce((sum, it) => sum + (it.quantity || 0), 0);
        supData.statusCounts.settledUnits += dUnits;
      }

      supData.dispatches.push({
        _id: disp._id,
        supplierInvoiceNo: disp.supplierInvoiceNo,
        status: disp.status || "dispatched",
        dispatchedAt: disp.dispatchedAt,
        dispatchedBy: disp.dispatchedBy?.name,
        totalAmount: disp.totalAmount,
        itemCount: (disp.items || []).length,
        transportRef: disp.transportRef,
        creditNoteRef: disp.creditNoteRef
      });
    });

    // Format final response array
    const suppliers = Array.from(supplierMap.values()).map((sup) => ({
      supplierName: sup.supplierName,
      totalUnits: sup.totalUnits,
      totalValue: Math.round(sup.totalValue * 100) / 100,
      statusCounts: sup.statusCounts,
      products: Array.from(sup.productsMap.values()),
      dispatches: sup.dispatches
    }));

    return res.json({
      month: targetMonth,
      suppliers
    });
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to generate monthly supplier summary" });
  }
};

/**
 * Acknowledge physical receipt of returns at warehouse
 * POST /api/returns/:id/receive
 */
exports.receiveReturnsAtWarehouse = async (req, res) => {
  try {
    const { id } = req.params;
    const { items, handoverNotes } = req.body;

    const returnDoc = await Return.findById(id);
    if (!returnDoc) {
      return res.status(404).json({ message: "Return record not found" });
    }

    const userId = req.user?._id;
    const now = new Date();

    let allReceived = true;
    let anyReceived = false;

    if (Array.isArray(items) && items.length > 0) {
      returnDoc.items.forEach((it) => {
        const match = items.find((recv) => recv.itemCode === it.itemCode);
        if (match) {
          const recvQty = Number(match.quantityReceived ?? it.quantity);
          it.warehouseReceivedQty = recvQty;
          it.warehouseReceivedAt = now;
          it.warehouseReceivedBy = userId;
          it.handoverNotes = match.handoverNotes || handoverNotes || "";

          if (recvQty >= it.quantity) {
            it.handoverStatus = "received";
            anyReceived = true;
          } else if (recvQty > 0) {
            it.handoverStatus = "partially_received";
            allReceived = false;
            anyReceived = true;
          } else {
            it.handoverStatus = "pending_handover";
            allReceived = false;
          }
        } else {
          allReceived = false;
        }
      });
    } else {
      returnDoc.items.forEach((it) => {
        it.handoverStatus = "received";
        it.warehouseReceivedQty = it.quantity;
        it.warehouseReceivedAt = now;
        it.warehouseReceivedBy = userId;
        it.handoverNotes = handoverNotes || "";
      });
      anyReceived = true;
      allReceived = true;
    }

    returnDoc.handoverStatus = allReceived ? "received" : (anyReceived ? "partially_received" : "pending_handover");
    returnDoc.warehouseReceivedAt = now;
    returnDoc.warehouseReceivedBy = userId;
    if (handoverNotes) returnDoc.handoverNotes = String(handoverNotes).trim();

    await returnDoc.save();

    const populated = await Return.findById(returnDoc._id)
      .populate("customer", "name code phone")
      .populate("cashier", "name")
      .populate("warehouseReceivedBy", "name")
      .populate("items.productId", "displayName itemCode supplier currentBillingPrice")
      .populate("tripId", "tripNo route");

    return res.json({
      message: "Warehouse handover recorded successfully.",
      returnRecord: populated
    });
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to record warehouse handover" });
  }
};

/**
 * Update Supplier Return Statement status (Dispatched -> Acknowledged -> Settled / Credit Received).
 * PATCH /api/returns/supplier-returns/:id/status
 * Restricted to Manager / Admin.
 */
exports.updateSupplierReturnStatus = async (req, res) => {
  try {
    if (!["manager", "admin"].includes(req.user?.role)) {
      return res.status(403).json({
        message: "Only managers or admins can update supplier return statement statuses."
      });
    }

    const { id } = req.params;
    const { status, creditNoteRef, settlementNotes, transportRef } = req.body || {};

    const allowedStatuses = ["dispatched", "partially_acknowledged", "acknowledged", "settled"];
    if (!status || !allowedStatuses.includes(status)) {
      return res.status(400).json({
        message: `Invalid status. Allowed values: ${allowedStatuses.join(", ")}.`
      });
    }

    const doc = await SupplierReturn.findById(id);
    if (!doc) {
      return res.status(404).json({ message: "Supplier return statement not found." });
    }

    if (doc.status === "settled" && status !== "settled") {
      return res.status(400).json({
        message: "This supplier return statement is already settled and cannot be reverted."
      });
    }

    doc.status = status;
    if ((status === "acknowledged" || status === "settled") && !doc.acknowledgedAt) {
      doc.acknowledgedAt = new Date();
    }
    if (creditNoteRef !== undefined) {
      doc.creditNoteRef = String(creditNoteRef).trim();
    }
    if (settlementNotes !== undefined) {
      doc.settlementNotes = String(settlementNotes).trim();
    }
    if (transportRef !== undefined) {
      doc.transportRef = String(transportRef).trim();
    }

    await doc.save();

    const populated = await SupplierReturn.findById(doc._id).populate("dispatchedBy", "name");
    return res.json({
      message: `Supplier return statement ${doc.supplierInvoiceNo} updated to ${status}.`,
      supplierReturn: populated
    });
  } catch (err) {
    return res.status(500).json({
      message: err.message || "Failed to update supplier return statement status."
    });
  }
};
