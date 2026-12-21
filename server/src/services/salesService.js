const Sale = require("../models/Sale");
const Product = require("../models/Product");
const StockBatch = require("../models/StockBatch");
const Return = require("../models/Return");
const { assertCustomerCreditLimit } = require("../utils/creditLimit");

const createSaleFromPayload = async ({
  items = [],
  returns = [],
  discount = 0,
  discountPercent,
  paidAmount = 0,
  paymentMethod = "cash",
  chequeBank,
  chequeNo,
  chequeDate,
  customer,
  saleType = "walk-in",
  cashierId,
  orderId,
  skipProductStockUpdate = false,
  skipBatchUpdate = false,
  tripId
}) => {
  if (!items.length) {
    throw new Error("No items provided");
  }

  const normalizedItems = [];
  const batchUpdates = [];
  const productStockUpdates = new Map();

  for (const item of items) {
    if (!item.productId || !item.quantity) {
      throw new Error("Product and quantity are required");
    }

    const product = await Product.findById(item.productId);
    if (!product) {
      throw new Error("Product not found");
    }

    if (product.status !== "active") {
      throw new Error("Product is inactive");
    }

    const qtyNeeded = Number(item.quantity);
    if (qtyNeeded <= 0) {
      throw new Error("Quantity must be greater than 0");
    }

    const providedBatches = Array.isArray(item.usedBatches) && item.usedBatches.length > 0;

    if (providedBatches) {
      const usedBatches = item.usedBatches.map((batch) => {
        const bQty = Number(batch.qty || 0);
        const bBilling = Number(batch.billingPrice || 0);
        const bSelling = Number(batch.sellingPrice || batch.billingPrice || 0);
        const bLineTotal =
          batch.lineTotal !== undefined && batch.lineTotal !== null
            ? Number(batch.lineTotal)
            : Math.round(bQty * bBilling * 100) / 100;
        const bSellingLineTotal =
          batch.sellingLineTotal !== undefined &&
          batch.sellingLineTotal !== null &&
          Number(batch.sellingLineTotal) > 0
            ? Number(batch.sellingLineTotal)
            : Math.round(bQty * bSelling * 100) / 100;
        return {
          batchId: batch.batchId,
          batchNo: batch.batchNo,
          qty: bQty,
          billingPrice: bBilling,
          sellingPrice: bSelling,
          lineTotal: bLineTotal,
          sellingLineTotal: bSellingLineTotal
        };
      });

      const allocatedQty = usedBatches.reduce((sum, batch) => sum + batch.qty, 0);
      if (allocatedQty < qtyNeeded) {
        throw new Error("Reserved stock does not cover requested quantity");
      }

      // Customer billing unit price from authorized snapshot or catalogue
      const billingUnitPrice =
        item.billingPrice !== undefined && item.billingPrice !== null
          ? Number(item.billingPrice)
          : item.unitPrice !== undefined && item.unitPrice !== null
          ? Number(item.unitPrice)
          : Number(product.currentBillingPrice || 0);

      if (billingUnitPrice <= 0 || isNaN(billingUnitPrice)) {
        throw new Error(`Billing price unavailable or invalid for product ${product.itemCode}`);
      }

      // Reference selling unit price snapshot
      const sellingUnitPrice =
        item.sellingPrice !== undefined && item.sellingPrice !== null
          ? Number(item.sellingPrice)
          : Number(product.currentSellingPrice || 0);

      const lineTotal = Math.round(qtyNeeded * billingUnitPrice * 100) / 100;

      normalizedItems.push({
        product: product._id,
        itemCode: item.itemCode || product.itemCode,
        itemName: item.itemName || product.displayName,
        quantity: qtyNeeded,
        sellingPrice: sellingUnitPrice,
        billingPrice: billingUnitPrice,
        lineTotal,
        usedBatches
      });
      continue;
    }

    // Direct POS sale: validate product customer billing price
    const rawBillingPrice =
      product.currentBillingPrice !== undefined
        ? product.currentBillingPrice
        : product.customerBillingPrice;

    if (
      rawBillingPrice === undefined ||
      rawBillingPrice === null ||
      isNaN(Number(rawBillingPrice)) ||
      Number(rawBillingPrice) <= 0
    ) {
      throw new Error(`Billing price unavailable or invalid for product ${product.itemCode} (${product.displayName})`);
    }

    const billingUnitPrice = Number(rawBillingPrice);
    const sellingUnitPrice = Number(product.currentSellingPrice || 0);

    const batches = await StockBatch.find({
      productId: item.productId,
      remainingQty: { $gt: 0 }
    }).sort({ receivedDate: 1, createdAt: 1, _id: 1 });

    const totalBatchAvailable = batches.reduce((sum, b) => sum + Number(b.remainingQty || 0), 0);
    if (totalBatchAvailable < qtyNeeded) {
      const err = new Error(
        `Insufficient stock for ${product.itemCode} (${product.displayName || product.productName}). Available: ${totalBatchAvailable}, requested: ${qtyNeeded}`
      );
      err.status = 409;
      err.statusCode = 409;
      err.itemCode = product.itemCode;
      err.availableQuantity = totalBatchAvailable;
      err.requestedQuantity = qtyNeeded;
      throw err;
    }

    let remaining = qtyNeeded;
    const usedBatches = [];

    for (const batch of batches) {
      if (remaining <= 0) {
        break;
      }

      const takeQty = Math.min(batch.remainingQty, remaining);
      remaining -= takeQty;
      const batchBilling = Number(batch.billingPrice || 0);
      const batchSelling = Number(batch.sellingPrice || product.currentSellingPrice || 0);

      usedBatches.push({
        batchId: batch._id,
        batchNo: batch.batchNo,
        qty: takeQty,
        billingPrice: batchBilling,
        sellingPrice: batchSelling,
        lineTotal: takeQty * batchBilling,
        sellingLineTotal: takeQty * batchSelling
      });

      batchUpdates.push({
        batchId: batch._id,
        takeQty
      });
    }

    if (remaining > 0) {
      const err = new Error(
        `Insufficient stock for ${product.itemCode} (${product.displayName || product.productName}). Available: ${qtyNeeded - remaining}, requested: ${qtyNeeded}`
      );
      err.status = 409;
      err.statusCode = 409;
      err.itemCode = product.itemCode;
      err.availableQuantity = qtyNeeded - remaining;
      err.requestedQuantity = qtyNeeded;
      throw err;
    }

    const batchLineTotalSum = usedBatches.reduce((sum, b) => sum + Number(b.lineTotal || 0), 0);
    const lineTotal = usedBatches.length > 0 && batchLineTotalSum > 0
      ? Math.round(batchLineTotalSum * 100) / 100
      : Math.round(qtyNeeded * billingUnitPrice * 100) / 100;
    const effectiveBillingPrice = Math.round((lineTotal / qtyNeeded) * 100) / 100;

    normalizedItems.push({
      product: product._id,
      itemCode: item.itemCode || product.itemCode,
      itemName: item.itemName || product.displayName,
      quantity: qtyNeeded,
      sellingPrice: sellingUnitPrice,
      billingPrice: effectiveBillingPrice,
      lineTotal,
      usedBatches
    });

    productStockUpdates.set(
      product._id.toString(),
      (productStockUpdates.get(product._id.toString()) || 0) + qtyNeeded
    );
  }

  const normalizedReturns = (Array.isArray(returns) ? returns : []).map((item) => {
    const qty = Number(item.quantity || 0);
    const price = Number(item.returnPrice || 0);
    const computedLineTotal =
      item.returnTotal !== undefined && item.returnTotal !== null && Number(item.returnTotal) > 0
        ? Math.round(Number(item.returnTotal) * 100) / 100
        : Math.round(qty * price * 100) / 100;
    return {
      ...item,
      quantity: qty,
      returnPrice: price,
      returnTotal: computedLineTotal,
      condition: ["resellable", "damaged", "expired"].includes(item.condition)
        ? item.condition
        : "resellable"
    };
  });

  const orderTotal = normalizedItems.reduce((sum, item) => sum + (item.lineTotal || 0), 0);
  const returnTotal =
    Math.round(normalizedReturns.reduce((sum, item) => sum + (item.returnTotal || 0), 0) * 100) /
    100;

  if (returnTotal > orderTotal) {
    throw new Error("Return total cannot exceed order total");
  }

  const baseTotal = Math.max(orderTotal - returnTotal, 0);

  // Authoritative percentage and monetary discount calculation
  let finalDiscount = 0;
  let finalDiscountPercent = 0;

  if (discountPercent !== undefined && discountPercent !== null && discountPercent !== "") {
    finalDiscountPercent = Math.min(100, Math.max(0, Number(discountPercent || 0)));
    finalDiscount = Math.round((baseTotal * (finalDiscountPercent / 100)) * 100) / 100;
  } else if (discount !== undefined && discount !== null) {
    finalDiscount = Math.min(baseTotal, Math.max(0, Number(discount || 0)));
    finalDiscountPercent = baseTotal > 0 ? Math.round((finalDiscount / baseTotal) * 10000) / 100 : 0;
  }

  const netTotal = Math.max(baseTotal - finalDiscount, 0);
  const dueAmount = Math.max(netTotal - paidAmount, 0);
  const balance = Math.max(paidAmount - netTotal, 0);

  let paymentStatus = "paid";
  if (dueAmount > 0) {
    paymentStatus = paidAmount > 0 ? "partial" : "credit";
  }

  // Enforce server-side customer credit limit BEFORE mutating inventory
  if (customer && dueAmount > 0) {
    await assertCustomerCreditLimit(customer, dueAmount);
  }

  // Atomic conditional stock deductions with rollback protection against race conditions
  const appliedBatchDeductions = [];
  const appliedProductDeductions = [];

  try {
    if (batchUpdates.length > 0 && !skipBatchUpdate) {
      for (const update of batchUpdates) {
        const updatedBatch = await StockBatch.findOneAndUpdate(
          { _id: update.batchId, remainingQty: { $gte: update.takeQty } },
          { $inc: { remainingQty: -update.takeQty } },
          { new: true }
        );

        if (!updatedBatch) {
          const err = new Error(
            "Stock conflict: Available units were claimed by another transaction during processing. Please refresh and retry."
          );
          err.status = 409;
          err.statusCode = 409;
          throw err;
        }

        appliedBatchDeductions.push(update);
      }
    }

    if (!skipProductStockUpdate) {
      for (const [productId, qty] of productStockUpdates.entries()) {
        const updatedProd = await Product.findOneAndUpdate(
          { _id: productId, totalStock: { $gte: qty } },
          { $inc: { totalStock: -qty } },
          { new: true }
        );

        if (!updatedProd) {
          const err = new Error(
            "Product stock conflict: Insufficient total stock remaining. Please refresh catalogue."
          );
          err.status = 409;
          err.statusCode = 409;
          throw err;
        }

        appliedProductDeductions.push({ productId, qty });
      }
    }
  } catch (err) {
    // Rollback any batches successfully deducted before collision
    for (const ded of appliedBatchDeductions) {
      await StockBatch.findByIdAndUpdate(ded.batchId, { $inc: { remainingQty: ded.takeQty } });
    }
    for (const ded of appliedProductDeductions) {
      await Product.findByIdAndUpdate(ded.productId, { $inc: { totalStock: ded.qty } });
    }
    throw err;
  }

  let sale;
  try {
    sale = await Sale.create({
      invoiceNo: `INV-${Date.now()}-${Math.floor(Math.random() * 1000).toString().padStart(3, "0")}`,
      orderId,
      customer,
      cashier: cashierId,
      tripId,
      items: normalizedItems,
      returns: normalizedReturns,
      orderTotal,
      returnTotal,
      subtotal: orderTotal,
      discount: finalDiscount,
      discountPercent: finalDiscountPercent,
      netTotal,
      paidAmount,
      dueAmount,
      balance,
      paymentMethod,
      chequeBank: paymentMethod === "cheque" ? chequeBank : undefined,
      chequeNo: paymentMethod === "cheque" ? chequeNo : undefined,
      chequeDate: paymentMethod === "cheque" && chequeDate ? new Date(chequeDate) : undefined,
      paymentStatus,
      saleType
    });
  } catch (createErr) {
    // Roll back stock deductions if Sale.create fails
    for (const ded of appliedBatchDeductions) {
      try {
        await StockBatch.findByIdAndUpdate(ded.batchId, { $inc: { remainingQty: ded.takeQty } });
      } catch {}
    }
    for (const ded of appliedProductDeductions) {
      try {
        await Product.findByIdAndUpdate(ded.productId, { $inc: { totalStock: ded.qty } });
      } catch {}
    }
    throw createErr;
  }

  if (normalizedReturns.length > 0) {
    let resolvedOrderNo = null;
    if (orderId) {
      try {
        const Order = require("../models/Order");
        const ord = await Order.findById(orderId).select("orderNo");
        if (ord) resolvedOrderNo = ord.orderNo;
      } catch {}
    }

    // Segregate returns that were already collected during booking vs newly collected returns
    const existingBookingReturnIds = new Set();
    const newReturnItems = [];
    const newReturnSaleIndices = [];
    let newReturnTotal = 0;

    for (let idx = 0; idx < normalizedReturns.length; idx++) {
      const item = normalizedReturns[idx];
      if (item.returnId) {
        existingBookingReturnIds.add(item.returnId.toString());
      } else {
        const lineTotal =
          Math.round((Number(item.returnTotal) || Number(item.quantity || 0) * Number(item.returnPrice || 0)) * 100) /
          100;
        newReturnTotal = Math.round((newReturnTotal + lineTotal) * 100) / 100;
        newReturnSaleIndices.push(idx);
        newReturnItems.push({
          productId: item.productId,
          itemCode: item.itemCode,
          itemName: item.itemName,
          quantity: item.quantity,
          returnPrice: item.returnPrice,
          returnTotal: lineTotal,
          condition: item.condition || "resellable",
          reason: item.reason || (orderId ? "Delivered market return" : "POS return"),
          originalInvoiceNo: item.originalInvoiceNo || (resolvedOrderNo ? `Order #${resolvedOrderNo}` : sale.invoiceNo),
          status: "pending",
          inspectionStatus: "pending_inspection",
          approvedResellableQty: 0,
          rejectedQty: 0
        });
      }
    }

    // Link already-collected booking returns to this sale invoice without duplicating the Return document
    if (existingBookingReturnIds.size > 0) {
      for (const retId of existingBookingReturnIds) {
        await Return.findByIdAndUpdate(retId, {
          saleId: sale._id,
          financialAdjustmentRef: sale.invoiceNo,
          financialAdjustmentStatus: "applied",
          ...(resolvedOrderNo ? { orderNo: resolvedOrderNo } : {}),
          ...(orderId ? { orderId } : {})
        });
      }
    }

    // Only create a new Return document if there are newly collected returns at delivery or direct POS
    if (newReturnItems.length > 0) {
      const createdReturnDoc = await Return.create({
        saleId: sale._id,
        orderId: orderId || undefined,
        orderNo: resolvedOrderNo || undefined,
        returnSource: orderId ? "delivery" : "direct",
        collectionStatus: "collected",
        collectedAt: new Date(),
        invoiceNo: sale.invoiceNo,
        customer,
        cashier: cashierId,
        tripId: sale.tripId,
        items: newReturnItems,
        returnTotal: Math.round(newReturnTotal * 100) / 100,
        status: "pending",
        handoverStatus: "pending_handover",
        inspectionStatus: "pending_inspection",
        financialAdjustmentRef: sale.invoiceNo,
        financialAdjustmentStatus: "applied",
        createdBy: cashierId
      });

      // Stamp authoritative returnId back onto sale.returns[] for strict 1:1 traceability
      newReturnSaleIndices.forEach((saleIdx) => {
        if (sale.returns[saleIdx]) {
          sale.returns[saleIdx].returnId = createdReturnDoc._id;
        }
      });
      await sale.save();
    }
  }

  await sale.populate([
    { path: "customer", select: "name phone address customerType" },
    { path: "cashier", select: "name" },
    { path: "tripId", select: "route" }
  ]);

  return sale;
};

module.exports = { createSaleFromPayload };