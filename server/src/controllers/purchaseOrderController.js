const mongoose = require("mongoose");
const Product = require("../models/Product");
const Order = require("../models/Order");
const StockBatch = require("../models/StockBatch");
const PurchaseOrder = require("../models/PurchaseOrder");

const VALID_SUPPLIERS = ["Ruhunu Foods", "Gajamuthu Foods"];
const round2 = (val) => Math.round(Number(val || 0) * 100) / 100;

/**
 * GET /api/stock/replenishment-summary
 * Returns active products filterable by supplier, categorized into:
 * - outOfStock (totalStock <= 0)
 * - lowStock (totalStock > 0 && totalStock <= reorderLevel)
 * - pendingOrderNeeds (products with active pending_delivery van orders)
 * Each item includes smart suggestedQty.
 */
exports.getReplenishmentSummary = async (req, res) => {
  try {
    const { supplier } = req.query;
    const productFilter = { status: "active" };
    if (supplier && VALID_SUPPLIERS.includes(supplier)) {
      productFilter.supplier = supplier;
    }

    const [products, pendingOrders] = await Promise.all([
      Product.find(productFilter)
        .populate("category", "name")
        .sort({ totalStock: 1, displayName: 1 })
        .lean(),
      Order.find({ orderStatus: "pending_delivery" })
        .select("items")
        .lean()
    ]);

    // Aggregate total pending van order demand per productId
    const demandMap = new Map();
    for (const order of pendingOrders) {
      for (const item of order.items || []) {
        const pid = (item.productId || item.product)?.toString();
        if (!pid) continue;
        const qty = Number(item.quantity || 0);
        if (qty > 0) {
          demandMap.set(pid, (demandMap.get(pid) || 0) + qty);
        }
      }
    }

    const outOfStock = [];
    const lowStock = [];
    const pendingOrderNeeds = [];
    const allProducts = [];

    for (const prod of products) {
      const pid = prod._id.toString();
      const currentStock = Number(prod.totalStock || 0);
      const reorderLevel = Number(prod.reorderLevel || 0);
      const pendingOrderDemand = demandMap.get(pid) || 0;
      const unitBillingPrice = Number(prod.currentBillingPrice || 0);
      const unitSellingPrice = Number(prod.currentSellingPrice || 0);

      const isOutOfStock = currentStock <= 0;
      const isLowStock = !isOutOfStock && reorderLevel > 0 && currentStock <= reorderLevel;
      const hasPendingDemand = pendingOrderDemand > 0;

      // Smart target buffer for out-of-stock / low-stock / pending-order items;
      // healthy in-stock items default to 0 until user selects/adjusts orderQty
      const needsReplenishment = isOutOfStock || isLowStock || hasPendingDemand;
      const baseTarget = Math.max(reorderLevel > 0 ? reorderLevel * 2 : 20, 15);
      const demandTarget = pendingOrderDemand + Math.max(reorderLevel, 10);
      const targetStock = Math.max(baseTarget, demandTarget);
      const suggestedQty = needsReplenishment
        ? Math.max(1, Math.ceil(targetStock - currentStock))
        : 0;

      const entry = {
        productId: prod._id,
        itemCode: prod.itemCode,
        productName: prod.productName,
        displayName: prod.displayName || `${prod.productName} ${prod.variant}`.trim(),
        variant: prod.variant || "",
        supplier: prod.supplier || "Ruhunu Foods",
        categoryName: prod.category?.name || "",
        currentStock,
        reorderLevel,
        pendingOrderDemand,
        suggestedQty,
        stockStatus: isOutOfStock ? "out_of_stock" : isLowStock ? "low_stock" : "healthy"
      };

      allProducts.push(entry);
      if (isOutOfStock) outOfStock.push(entry);
      if (isLowStock) lowStock.push(entry);
      if (hasPendingDemand) pendingOrderNeeds.push(entry);
    }

    // Per-supplier quick alert counts
    const supplierSummary = VALID_SUPPLIERS.map((sup) => {
      const supAll = allProducts.filter((i) => i.supplier === sup).length;
      const supOut = outOfStock.filter((i) => i.supplier === sup).length;
      const supLow = lowStock.filter((i) => i.supplier === sup).length;
      const supPending = pendingOrderNeeds.filter((i) => i.supplier === sup).length;
      return {
        supplier: sup,
        allProductsCount: supAll,
        outOfStockCount: supOut,
        lowStockCount: supLow,
        pendingOrderNeedsCount: supPending,
        totalAttentionCount: supOut + supLow
      };
    });

    return res.json({
      supplier: supplier && VALID_SUPPLIERS.includes(supplier) ? supplier : "all",
      counts: {
        allProductsCount: allProducts.length,
        outOfStockCount: outOfStock.length,
        lowStockCount: lowStock.length,
        pendingOrderNeedsCount: pendingOrderNeeds.length,
        totalAttentionCount: outOfStock.length + lowStock.length
      },
      supplierSummary,
      outOfStock,
      lowStock,
      pendingOrderNeeds,
      allProducts
    });
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to load replenishment summary" });
  }
};

/**
 * POST /api/stock/requisitions
 * Creates a PO-* stock order requisition for Ruhunu Foods or Gajamuthu Foods.
 */
exports.createRequisition = async (req, res) => {
  try {
    const { supplier, items, notes, status } = req.body;

    if (!supplier || !VALID_SUPPLIERS.includes(supplier)) {
      return res.status(400).json({
        message: "Valid supplier ('Ruhunu Foods' or 'Gajamuthu Foods') is required."
      });
    }

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ message: "At least one product item is required to create a stock order." });
    }

    const productIds = items.map((it) => it.productId).filter(Boolean);
    const dbProducts = await Product.find({ _id: { $in: productIds } }).lean();
    const productMap = new Map(dbProducts.map((p) => [p._id.toString(), p]));

    const normalizedItems = [];
    let totalAmount = 0;

    for (const rawItem of items) {
      const pid = rawItem.productId?.toString();
      const prod = pid ? productMap.get(pid) : null;
      if (!prod) {
        return res.status(400).json({ message: `Product not found for ID: ${pid || "unknown"}` });
      }

      const orderQty = Number(rawItem.orderQty);
      if (!Number.isFinite(orderQty) || orderQty <= 0) {
        return res.status(400).json({
          message: `Order quantity must be greater than 0 for ${prod.displayName || prod.itemCode}.`
        });
      }

      const unitBillingPrice =
        rawItem.unitBillingPrice !== undefined && Number(rawItem.unitBillingPrice) >= 0
          ? Number(rawItem.unitBillingPrice)
          : 0;
      const unitSellingPrice =
        rawItem.unitSellingPrice !== undefined && Number(rawItem.unitSellingPrice) >= 0
          ? Number(rawItem.unitSellingPrice)
          : 0;

      const lineTotal = round2(orderQty * unitBillingPrice);
      totalAmount = round2(totalAmount + lineTotal);

      normalizedItems.push({
        productId: prod._id,
        itemCode: prod.itemCode,
        productName: prod.displayName || prod.productName,
        variant: prod.variant || "",
        currentStock: Number(prod.totalStock || 0),
        reorderLevel: Number(prod.reorderLevel || 0),
        pendingOrderDemand: Number(rawItem.pendingOrderDemand || 0),
        suggestedQty: Number(rawItem.suggestedQty || 0),
        orderQty,
        receivedQty: 0,
        unitBillingPrice,
        unitSellingPrice,
        lineTotal
      });
    }

    const initialStatus = status === "sent" ? "sent" : "draft";
    const poNo = `PO-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;

    const po = await PurchaseOrder.create({
      poNo,
      supplier,
      items: normalizedItems,
      totalAmount,
      status: initialStatus,
      notes: notes ? String(notes).trim() : "",
      createdBy: req.user?._id,
      ...(initialStatus === "sent" ? { sentAt: new Date() } : {})
    });

    const populated = await PurchaseOrder.findById(po._id)
      .populate("createdBy", "name email")
      .populate("receivedBy", "name email")
      .populate("items.productId", "displayName variant totalStock currentBillingPrice currentSellingPrice");

    return res.status(201).json(populated);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to create stock requisition" });
  }
};

/**
 * GET /api/stock/requisitions
 * Lists all PO-* stock requisitions (optionally filtered by supplier or status).
 */
exports.listRequisitions = async (req, res) => {
  try {
    const { supplier, status } = req.query;
    const filter = {};
    if (supplier && VALID_SUPPLIERS.includes(supplier)) {
      filter.supplier = supplier;
    }
    if (status && ["draft", "sent", "received", "cancelled"].includes(status)) {
      filter.status = status;
    }

    const pos = await PurchaseOrder.find(filter)
      .populate("createdBy", "name email")
      .populate("receivedBy", "name email")
      .populate("items.productId", "displayName variant totalStock currentBillingPrice currentSellingPrice")
      .sort({ createdAt: -1 });

    return res.json(pos);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to list stock requisitions" });
  }
};

/**
 * GET /api/stock/requisitions/:id
 */
exports.getRequisitionById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(404).json({ message: "Stock requisition not found." });
    }
    const po = await PurchaseOrder.findById(req.params.id)
      .populate("createdBy", "name email")
      .populate("receivedBy", "name email")
      .populate("items.productId", "displayName itemCode totalStock currentBillingPrice currentSellingPrice");

    if (!po) {
      return res.status(404).json({ message: "Stock requisition not found." });
    }

    return res.json(po);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to load stock requisition" });
  }
};

/**
 * PATCH /api/stock/requisitions/:id/status
 * Updates PO status ('sent' or 'cancelled').
 */
exports.updateRequisitionStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Stock requisition not found." });
    }

    if (!["sent", "cancelled"].includes(status)) {
      return res.status(400).json({
        message: "Status must be 'sent' or 'cancelled'. Use the /receive endpoint to receive stock."
      });
    }

    const po = await PurchaseOrder.findById(id);
    if (!po) {
      return res.status(404).json({ message: "Stock requisition not found." });
    }

    if (po.status === "received") {
      return res.status(400).json({ message: "Cannot modify a stock order that has already been received." });
    }

    if (po.status === "cancelled") {
      return res.status(400).json({ message: "Cannot modify a cancelled stock order." });
    }

    po.status = status;
    if (status === "sent" && !po.sentAt) {
      po.sentAt = new Date();
    }
    if (notes !== undefined) {
      po.notes = String(notes).trim();
    }

    await po.save();

    const populated = await PurchaseOrder.findById(po._id)
      .populate("createdBy", "name email")
      .populate("receivedBy", "name email")
      .populate("items.productId", "displayName variant totalStock currentBillingPrice currentSellingPrice");

    return res.json(populated);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to update stock requisition status" });
  }
};

/**
 * POST /api/stock/requisitions/:id/receive
 * One-Click Stock Intake:
 * Converts received PO-* items directly into FIFO StockBatch records,
 * increments Product.totalStock, updates current billing/selling prices,
 * and marks the PurchaseOrder as "received".
 */
exports.receiveRequisition = async (req, res) => {
  try {
    const { id } = req.params;
    const { items: overrideItems, receivedDate, notes } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(404).json({ message: "Stock requisition not found." });
    }

    const po = await PurchaseOrder.findById(id);
    if (!po) {
      return res.status(404).json({ message: "Stock requisition not found." });
    }

    if (po.status === "received") {
      return res.status(400).json({ message: "This stock order has already been received into inventory." });
    }

    if (po.status === "cancelled") {
      return res.status(400).json({ message: "Cannot receive a cancelled stock order." });
    }

    const overrideMap = new Map();
    if (Array.isArray(overrideItems)) {
      for (const ov of overrideItems) {
        const key = (ov.productId || ov.itemCode || "").toString();
        if (key) overrideMap.set(key, ov);
      }
    }

    const effectiveReceivedDate = receivedDate ? new Date(receivedDate) : new Date();

    // Step 1: Validate ALL PO items and products BEFORE mutating any database documents
    const preparedItems = [];
    let totalReceivedUnits = 0;
    let receivedTotalAmount = 0;

    for (let idx = 0; idx < po.items.length; idx++) {
      const poItem = po.items[idx];
      const pidStr = poItem.productId.toString();
      const ov = overrideMap.get(pidStr) || overrideMap.get(poItem.itemCode) || null;

      const receivedQty =
        ov && ov.receivedQty !== undefined && ov.receivedQty !== null
          ? Number(ov.receivedQty)
          : Number(poItem.orderQty || 0);

      if (!Number.isFinite(receivedQty) || receivedQty < 0) {
        return res.status(400).json({
          message: `Invalid received quantity for ${poItem.productName} (${poItem.itemCode}).`
        });
      }

      const product = await Product.findById(poItem.productId);
      if (!product) {
        return res.status(404).json({ message: `Product ${poItem.itemCode} no longer exists.` });
      }

      const billingPrice =
        ov && ov.billingPrice !== undefined && ov.billingPrice !== "" && Number(ov.billingPrice) >= 0
          ? Number(ov.billingPrice)
          : Number(poItem.unitBillingPrice || product.currentBillingPrice || 0);

      const sellingPrice =
        ov && ov.sellingPrice !== undefined && ov.sellingPrice !== "" && Number(ov.sellingPrice) >= 0
          ? Number(ov.sellingPrice)
          : Number(poItem.unitSellingPrice || product.currentSellingPrice || 0);

      const expiryDateVal =
        ov && ov.expiryDate
          ? new Date(ov.expiryDate)
          : poItem.expiryDate
          ? new Date(poItem.expiryDate)
          : undefined;
      const validExpiry =
        expiryDateVal && !Number.isNaN(expiryDateVal.getTime()) ? expiryDateVal : undefined;

      const lineTotal = round2(receivedQty * billingPrice);
      receivedTotalAmount = round2(receivedTotalAmount + lineTotal);
      totalReceivedUnits += receivedQty;

      preparedItems.push({
        idx,
        poItem,
        product,
        receivedQty,
        billingPrice,
        sellingPrice,
        validExpiry,
        lineTotal
      });
    }

    if (totalReceivedUnits <= 0) {
      return res.status(400).json({
        message: "At least one item must have a received quantity greater than 0."
      });
    }

    // Step 2: Atomic state lock to prevent duplicate concurrent PO stock intake
    const lockedPo = await PurchaseOrder.findOneAndUpdate(
      {
        _id: po._id,
        status: { $nin: ["received", "cancelled"] },
        receivingInProgress: { $ne: true }
      },
      { $set: { receivingInProgress: true } },
      { new: true }
    );

    if (!lockedPo) {
      return res.status(409).json({
        message: "This stock order is already being received or has already been received."
      });
    }

    // Step 3: Create FIFO batches and increment Product.totalStock atomically with full rollback on error
    const createdBatches = [];
    const appliedProductIncrements = [];

    try {
      for (const entry of preparedItems) {
        const { idx, product, receivedQty, billingPrice, sellingPrice, validExpiry, lineTotal } = entry;
        const targetItem = lockedPo.items[idx];
        targetItem.receivedQty = receivedQty;
        targetItem.unitBillingPrice = billingPrice;
        targetItem.unitSellingPrice = sellingPrice;
        targetItem.lineTotal = lineTotal;
        if (validExpiry) {
          targetItem.expiryDate = validExpiry;
        }

        if (receivedQty > 0) {
          const batchNo = `B-${lockedPo.poNo}-${targetItem.itemCode}-${idx + 1}`;
          const batch = await StockBatch.create({
            productId: product._id,
            batchNo,
            billingPrice,
            sellingPrice,
            quantity: receivedQty,
            remainingQty: receivedQty,
            expiryDate: validExpiry,
            receivedDate: effectiveReceivedDate,
            createdBy: req.user?._id
          });

          targetItem.createdBatchId = batch._id;
          createdBatches.push(batch);

          const priceUpdates = {};
          if (billingPrice > 0) priceUpdates.currentBillingPrice = billingPrice;
          if (sellingPrice > 0) priceUpdates.currentSellingPrice = sellingPrice;

          await Product.findByIdAndUpdate(product._id, {
            $inc: { totalStock: receivedQty },
            ...(Object.keys(priceUpdates).length > 0 ? { $set: priceUpdates } : {})
          });
          appliedProductIncrements.push({ productId: product._id, qty: receivedQty });
        }
      }

      lockedPo.status = "received";
      lockedPo.receivingInProgress = false;
      lockedPo.receivedAt = effectiveReceivedDate;
      lockedPo.receivedBy = req.user?._id;
      lockedPo.totalAmount = receivedTotalAmount;
      if (!lockedPo.sentAt) lockedPo.sentAt = effectiveReceivedDate;
      if (notes !== undefined && String(notes).trim()) {
        lockedPo.notes = lockedPo.notes
          ? `${lockedPo.notes} | Received: ${String(notes).trim()}`
          : String(notes).trim();
      }

      await lockedPo.save();
    } catch (intakeErr) {
      // Roll back created batches, product increments, and release lock
      for (const inc of appliedProductIncrements) {
        try {
          await Product.findByIdAndUpdate(inc.productId, { $inc: { totalStock: -inc.qty } });
        } catch {}
      }
      if (createdBatches.length > 0) {
        try {
          await StockBatch.deleteMany({ _id: { $in: createdBatches.map((b) => b._id) } });
        } catch {}
      }
      try {
        await PurchaseOrder.findByIdAndUpdate(lockedPo._id, {
          $set: { receivingInProgress: false }
        });
      } catch {}
      throw intakeErr;
    }

    const populated = await PurchaseOrder.findById(lockedPo._id)
      .populate("createdBy", "name email")
      .populate("receivedBy", "name email")
      .populate("items.productId", "displayName variant totalStock currentBillingPrice currentSellingPrice");

    return res.json({
      message: `Stock received! Created ${createdBatches.length} FIFO batch(es) totaling ${totalReceivedUnits} unit(s).`,
      purchaseOrder: populated,
      createdBatches,
      totalReceivedUnits
    });
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to receive stock order into inventory" });
  }
};

