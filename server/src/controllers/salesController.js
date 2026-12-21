const mongoose = require("mongoose");
const Sale = require("../models/Sale");
const Order = require("../models/Order");
const Product = require("../models/Product");
const StockBatch = require("../models/StockBatch");
const Return = require("../models/Return");
const MonthlySalesSnapshot = require("../models/MonthlySalesSnapshot");
const { createSaleFromPayload } = require("../services/salesService");
const TripSession = require("../models/TripSession");
const Customer = require("../models/Customer");
const Payment = require("../models/Payment");

const round2 = (val) => Math.round(Number(val || 0) * 100) / 100;

const restoreSaleStock = async (saleItems, session = null) => {
  const restoreBatches = [];
  const stockUpdates = new Map();

  for (const item of saleItems || []) {
    const usedBatches = item.usedBatches || [];
    let batchQtySum = 0;

    for (const batch of usedBatches) {
      const bId = batch.batchId?._id || batch.batchId;
      const bQty = Number(batch.qty || 0);
      if (bId && bQty > 0) {
        batchQtySum += bQty;
        restoreBatches.push({
          updateOne: {
            filter: { _id: bId },
            update: { $inc: { remainingQty: bQty } }
          }
        });
      }
    }

    const pId = item.product?._id || item.product || item.productId?._id || item.productId;
    const restoreProductQty = batchQtySum > 0 ? batchQtySum : Number(item.quantity || 0);
    if (pId && restoreProductQty > 0) {
      const pIdStr = pId.toString();
      stockUpdates.set(pIdStr, (stockUpdates.get(pIdStr) || 0) + restoreProductQty);
    }
  }

  const opts = session ? { session } : {};

  if (restoreBatches.length > 0) {
    await StockBatch.bulkWrite(restoreBatches, opts);
  }

  if (stockUpdates.size > 0) {
    await Product.bulkWrite(
      [...stockUpdates.entries()].map(([productId, qty]) => ({
        updateOne: {
          filter: { _id: productId },
          update: { $inc: { totalStock: qty } }
        }
      })),
      opts
    );
  }
};

const hasProcessedLinkedReturns = (linkedReturns = []) => {
  return linkedReturns.some((ret) => {
    if (
      ret.status === "dispatched" ||
      Boolean(ret.dispatchedAt) ||
      Boolean(ret.supplierInvoiceNo) ||
      (ret.inspectionStatus && ret.inspectionStatus !== "pending_inspection") ||
      Boolean(ret.inspectedAt)
    ) {
      return true;
    }

    return (ret.items || []).some(
      (item) =>
        item.status === "dispatched" ||
        Boolean(item.dispatchedAt) ||
        Boolean(item.supplierInvoiceNo) ||
        (item.inspectionStatus && item.inspectionStatus !== "pending_inspection") ||
        Number(item.approvedResellableQty || 0) > 0 ||
        Boolean(item.stockBatchId)
    );
  });
};

const createSale = async (req, res) => {
  const {
    items = [],
    returns = [],
    discount = 0,
    discountPercent,
    paidAmount = 0,
    paymentMethod = "cash",
    chequeBank: bodyChequeBank,
    bankName,
    chequeNo,
    chequeDate,
    customer,
    saleType = "walk-in"
  } = req.body;
  const chequeBank = bodyChequeBank || bankName;

  try {
    // 1. Check if the current user has an active trip session
    const activeTrip = await TripSession.findOne({
      rep: req.user?._id,
      status: "active"
    });

    // 2. Create the sale with the active trip ID associated
    const sale = await createSaleFromPayload({
      items,
      returns,
      discount,
      discountPercent,
      paidAmount,
      paymentMethod,
      chequeBank,
      chequeNo,
      chequeDate,
      customer,
      saleType,
      cashierId: req.user?._id,
      tripId: activeTrip ? activeTrip._id : undefined
    });

    const netCollected = sale.paidAmount - (sale.balance || 0);

    // 3. Update customer outstanding balance if a customer is selected
    if (customer) {
      // If it has due amount, increase outstanding balance
      if (sale.dueAmount > 0) {
        await Customer.findByIdAndUpdate(customer, {
          $inc: { outstandingBalance: sale.dueAmount }
        });
      }

      // If a payment is collected at POS, record it as a Payment transaction
      if (netCollected > 0) {
        const paymentPayload = {
          paymentNo: `PAY-${Date.now()}`,
          customer,
          amount: netCollected,
          paymentMethod,
          receivedBy: req.user?._id,
          allocations: [
            {
              invoice: sale._id,
              invoiceNo: sale.invoiceNo,
              allocatedAmount: netCollected
            }
          ],
          tripId: activeTrip ? activeTrip._id : undefined
        };

        if (paymentMethod === "cheque") {
          paymentPayload.chequeNo = chequeNo;
          paymentPayload.bankName = chequeBank;
          paymentPayload.chequeDate = chequeDate ? new Date(chequeDate) : new Date();
          paymentPayload.chequeStatus = "pending";
        }

        const payment = await Payment.create(paymentPayload);

        if (activeTrip) {
          activeTrip.paymentsCollected.push(payment._id);
        }
      }
    }

    // 4. Update expected collections on the active trip
    if (activeTrip && netCollected > 0) {
      if (paymentMethod === "cash") {
        activeTrip.expectedCollections.cash = (activeTrip.expectedCollections.cash || 0) + netCollected;
      } else if (paymentMethod === "cheque") {
        activeTrip.expectedCollections.cheque = (activeTrip.expectedCollections.cheque || 0) + netCollected;
      }
      await activeTrip.save();
    }

    return res.status(201).json(sale);
  } catch (err) {
    const status = err.status || err.statusCode || 400;
    return res.status(status).json({
      message: err.message || "Failed to complete sale",
      itemCode: err.itemCode,
      availableQuantity: err.availableQuantity,
      requestedQuantity: err.requestedQuantity,
      creditLimit: err.creditLimit,
      outstandingBalance: err.outstandingBalance,
      availableCredit: err.availableCredit,
      requestedCredit: err.requestedCredit
    });
  }
};

const listSales = async (req, res) => {
  const filter = {};

  if (req.user?.role === "rep" || req.query.mine === "true") {
    filter.cashier = req.user?._id;

    // Scope strictly to active trip session for rep
    const activeTrip = await TripSession.findOne({
      rep: req.user?._id,
      status: "active"
    });
    if (activeTrip) {
      filter.tripId = activeTrip._id;
    } else if (req.user?.role === "rep") {
      filter.tripId = new (require("mongoose")).Types.ObjectId();
    }
  }

  // Optional Sri Lanka (+05:30) date-window filter
  if (req.query.from || req.query.to) {
    const { getSriLankaRangeBounds } = require("../utils/sriLankaDate");
    const { start, end } = getSriLankaRangeBounds(req.query.from, req.query.to);
    filter.createdAt = {};
    if (start) filter.createdAt.$gte = start;
    if (end) filter.createdAt.$lte = end;
  }

  let query = Sale.find(filter)
    .populate("customer", "name phone address customerType")
    .populate("cashier", "name")
    .populate("tripId", "route")
    .populate("orderId", "orderNo")
    .sort({ createdAt: -1 });

  // Optional pagination (fully backward-compatible when omitted)
  const limitNum = req.query.limit !== undefined ? Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500) : null;
  const pageNum = req.query.page !== undefined ? Math.max(parseInt(req.query.page, 10) || 1, 1) : 1;
  if (limitNum) {
    query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
  }

  const sales = await query;
  return res.json(sales);
};

const getSale = async (req, res) => {
  const sale = await Sale.findById(req.params.id)
    .populate("customer", "name phone address customerType")
    .populate("cashier", "name")
    .populate("tripId", "route")
    .populate("orderId", "orderNo");
  if (!sale) {
    return res.status(404).json({ message: "Sale not found" });
  }
  if (
    req.user?.role === "rep" &&
    sale.cashier &&
    String(sale.cashier._id || sale.cashier) !== String(req.user._id)
  ) {
    return res.status(403).json({ message: "Forbidden: You can only view your own sales." });
  }
  return res.json(sale);
};

const getSaleByInvoice = async (req, res) => {
  const sale = await Sale.findOne({ invoiceNo: req.params.invoiceNo })
    .populate("customer", "name phone address customerType")
    .populate("cashier", "name")
    .populate("tripId", "route")
    .populate("orderId", "orderNo");
  if (!sale) {
    return res.status(404).json({ message: "Sale not found" });
  }
  if (
    req.user?.role === "rep" &&
    sale.cashier &&
    String(sale.cashier._id || sale.cashier) !== String(req.user._id)
  ) {
    return res.status(403).json({ message: "Forbidden: You can only view your own invoices." });
  }
  return res.json(sale);
};

const cancelSale = async (req, res) => {
  try {
    const sale = await Sale.findById(req.params.id);
    if (!sale) {
      return res.status(404).json({ message: "Sale not found" });
    }

    // 1. Idempotency safeguard: repeated calls return the cancelled sale safely without double reversal
    if (sale.status === "cancelled") {
      await sale.populate([
        { path: "customer", select: "name phone address customerType" },
        { path: "cashier", select: "name" },
        { path: "tripId", select: "route" }
      ]);
      return res.json(sale);
    }

    // 2. Require a non-empty cancellation reason
    const reason = (req.body?.reason || req.body?.cancellationReason || "").trim();
    if (!reason) {
      return res.status(400).json({ message: "Cancellation reason is required." });
    }

    // 3. Block cancellation if linked returns have already been inspected/restocked or dispatched
    const returnOrConditions = [{ saleId: sale._id }];
    if (sale.orderId) {
      returnOrConditions.push({ orderId: sale.orderId });
    }
    const embeddedReturnIds = (sale.returns || [])
      .map((r) => r.returnId)
      .filter(Boolean);
    if (embeddedReturnIds.length > 0) {
      returnOrConditions.push({ _id: { $in: embeddedReturnIds } });
    }

    const linkedReturns = await Return.find({
      $or: returnOrConditions,
      collectionStatus: { $ne: "voided" }
    });

    if (hasProcessedLinkedReturns(linkedReturns)) {
      return res.status(400).json({
        message:
          "Cannot cancel sale because linked returns have already been inspected, restocked, or dispatched."
      });
    }

    const now = new Date();
    const unpaidDue = round2(sale.dueAmount || 0);
    const previousStatus = sale.status;
    const previousPaymentStatus = sale.paymentStatus;
    const previousDueAmount = sale.dueAmount;

    let isReplicaSet = false;
    try {
      const topologyType = mongoose.connection?.client?.topology?.description?.type;
      if (topologyType === "ReplicaSetWithPrimary" || topologyType === "Sharded") {
        isReplicaSet = true;
      }
    } catch {
      isReplicaSet = false;
    }

    const applySideEffects = async (session = null) => {
      const opts = session ? { session } : {};

      // Restore exact FIFO batch quantities and product totalStock
      if (sale.items && sale.items.length > 0) {
        await restoreSaleStock(sale.items, session);
      }

      // Subtract unpaid dueAmount from customer outstandingBalance (never below 0)
      if (sale.customer && unpaidDue > 0) {
        const customerQuery = Customer.findById(sale.customer);
        const customerDoc = session ? await customerQuery.session(session) : await customerQuery;
        if (customerDoc) {
          customerDoc.outstandingBalance = Math.max(
            0,
            round2((customerDoc.outstandingBalance || 0) - unpaidDue)
          );
          await customerDoc.save(opts);
        }
      }

      // Update any linked Order status consistently
      if (sale.orderId) {
        await Order.findByIdAndUpdate(
          sale.orderId,
          {
            $set: {
              orderStatus: "cancelled",
              paymentStatus: "not_collected",
              dueAmount: 0,
              stockReserved: false,
              cancellationReason: reason,
              cancelledBy: req.user?._id,
              cancelledAt: now
            }
          },
          opts
        );
      }

      // Void/reverse linked Payment records and adjust active trip expected collections
      const linkedPaymentsQuery = Payment.find({
        status: { $ne: "voided" },
        $or: [
          { "allocations.invoice": sale._id },
          { "allocations.invoiceNo": sale.invoiceNo }
        ]
      });
      const linkedPayments = session
        ? await linkedPaymentsQuery.session(session)
        : await linkedPaymentsQuery;

      const tripCollectionAdjustments = new Map(); // tripId -> { cash: number, cheque: number }
      const recordTripDecrement = (tripIdVal, methodVal, amtVal) => {
        if (!tripIdVal || amtVal <= 0) return;
        const m = String(methodVal || "").toLowerCase();
        if (m !== "cash" && m !== "cheque") return;
        const key = tripIdVal.toString();
        const cur = tripCollectionAdjustments.get(key) || { cash: 0, cheque: 0 };
        cur[m] = round2(cur[m] + amtVal);
        tripCollectionAdjustments.set(key, cur);
      };

      for (const pay of linkedPayments) {
        const matchingAllocAmt = round2(
          (pay.allocations || [])
            .filter(
              (a) =>
                (a.invoice && a.invoice.toString() === sale._id.toString()) ||
                a.invoiceNo === sale.invoiceNo
            )
            .reduce((sum, a) => sum + Number(a.allocatedAmount || 0), 0)
        );
        const remainingAllocs = (pay.allocations || []).filter(
          (a) =>
            !(
              (a.invoice && a.invoice.toString() === sale._id.toString()) ||
              a.invoiceNo === sale.invoiceNo
            )
        );

        const isAlreadyReturnedCheque =
          pay.paymentMethod === "cheque" && pay.chequeStatus === "returned";

        if (remainingAllocs.length === 0 || round2((pay.amount || 0) - matchingAllocAmt) <= 0) {
          const voidAmt = round2(pay.amount || 0);
          pay.status = "voided";
          pay.voidedAt = now;
          pay.voidedBy = req.user?._id;
          pay.voidReason = `Sale ${sale.invoiceNo} cancelled: ${reason}`;
          await pay.save(opts);

          if (!isAlreadyReturnedCheque) {
            recordTripDecrement(pay.tripId, pay.paymentMethod, voidAmt);
          }
        } else {
          // Multi-invoice payment: detach only this cancelled invoice's allocation
          pay.allocations = remainingAllocs;
          pay.amount = Math.max(0, round2((pay.amount || 0) - matchingAllocAmt));
          await pay.save(opts);

          if (!isAlreadyReturnedCheque) {
            recordTripDecrement(pay.tripId, pay.paymentMethod, matchingAllocAmt);
          }
        }
      }

      // Walk-in sales without a customer don't create a Payment doc, but still added to activeTrip.expectedCollections
      if (!sale.customer && sale.tripId && linkedPayments.length === 0) {
        const netCollected = round2(Math.max(0, Number(sale.paidAmount || 0) - Number(sale.balance || 0)));
        if (netCollected > 0) {
          recordTripDecrement(sale.tripId, sale.paymentMethod, netCollected);
        }
      }

      for (const [tripIdStr, dec] of tripCollectionAdjustments.entries()) {
        const tripQuery = TripSession.findById(tripIdStr);
        const tripDoc = session ? await tripQuery.session(session) : await tripQuery;
        if (tripDoc && tripDoc.status === "active") {
          if (dec.cash > 0) {
            tripDoc.expectedCollections.cash = Math.max(
              0,
              round2((tripDoc.expectedCollections?.cash || 0) - dec.cash)
            );
          }
          if (dec.cheque > 0) {
            tripDoc.expectedCollections.cheque = Math.max(
              0,
              round2((tripDoc.expectedCollections?.cheque || 0) - dec.cheque)
            );
          }
          await tripDoc.save(opts);
        }
      }

      // Void any uninspected/undispatched linked returns so they cannot be inspected later
      if (linkedReturns.length > 0) {
        await Return.updateMany(
          { _id: { $in: linkedReturns.map((r) => r._id) } },
          {
            $set: {
              collectionStatus: "voided",
              financialAdjustmentStatus: "voided",
              updatedBy: req.user?._id
            }
          },
          opts
        );
      }
    };

    if (isReplicaSet) {
      const session = await mongoose.startSession();
      session.startTransaction();
      try {
        const currentSale = await Sale.findById(req.params.id).session(session);
        if (!currentSale || currentSale.status === "cancelled") {
          await session.abortTransaction();
          session.endSession();
          return res.json(currentSale || sale);
        }

        currentSale.status = "cancelled";
        currentSale.paymentStatus = "cancelled";
        currentSale.dueAmount = 0;
        currentSale.cancellationReason = reason;
        currentSale.cancelledBy = req.user?._id;
        currentSale.cancelledAt = now;
        await currentSale.save({ session });

        await applySideEffects(session);

        await session.commitTransaction();
        session.endSession();

        await currentSale.populate([
          { path: "customer", select: "name phone address customerType" },
          { path: "cashier", select: "name" },
          { path: "tripId", select: "route" }
        ]);
        return res.json(currentSale);
      } catch (txErr) {
        await session.abortTransaction();
        session.endSession();
        throw txErr;
      }
    } else {
      // Standalone MongoDB: atomic state lock + rollback protection
      const lockedSale = await Sale.findOneAndUpdate(
        { _id: sale._id, status: { $ne: "cancelled" } },
        {
          $set: {
            status: "cancelled",
            paymentStatus: "cancelled",
            dueAmount: 0,
            cancellationReason: reason,
            cancelledBy: req.user?._id,
            cancelledAt: now
          }
        },
        { new: true }
      );

      if (!lockedSale) {
        const recheck = await Sale.findById(req.params.id)
          .populate("customer", "name phone address customerType")
          .populate("cashier", "name")
          .populate("tripId", "route");
        if (recheck?.status === "cancelled") {
          return res.json(recheck);
        }
        return res.status(409).json({ message: "Sale state conflict during cancellation" });
      }

      try {
        await applySideEffects(null);
      } catch (reverseErr) {
        await Sale.findByIdAndUpdate(sale._id, {
          $set: {
            status: previousStatus,
            paymentStatus: previousPaymentStatus,
            dueAmount: previousDueAmount
          },
          $unset: { cancellationReason: 1, cancelledBy: 1, cancelledAt: 1 }
        });
        throw reverseErr;
      }

      await lockedSale.populate([
        { path: "customer", select: "name phone address customerType" },
        { path: "cashier", select: "name" },
        { path: "tripId", select: "route" }
      ]);
      return res.json(lockedSale);
    }
  } catch (err) {
    console.error("[cancelSale Error]:", err);
    return res.status(err.status || 500).json({
      message: err.message || "Failed to cancel sale"
    });
  }
};

const getSalePdf = async (_req, res) => {
  return res.status(501).json({ message: "PDF generation not implemented" });
};

/**
 * DELETE /api/sales/tablet-cleanup
 *
 * End-of-Month Cleanup – 3 sequential steps:
 *
 * Step A  Aggregate revenue + profit from paid invoices older than 30 days,
 *         grouped by calendar month.
 *
 * Step B  Upsert those totals into MonthlySalesSnapshot (addToSet so repeated
 *         cleanups in the same month safely accumulate, not overwrite).
 *
 * Step C  Delete those exact invoices from the Sale collection.
 *         Credit / partial / cancelled invoices are NEVER touched.
 */
const tabletCleanup = async (req, res) => {
  try {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 30);  // older than 30 days

    // Exclude any paid sales that still have a pending cheque payment so a future bounce can re-open them
    const pendingChequePayments = await Payment.find({
      paymentMethod: "cheque",
      status: { $ne: "voided" },
      $or: [
        { chequeStatus: "pending" },
        { chequeStatus: { $exists: false } },
        { chequeStatus: null }
      ]
    }).select("allocations");

    const pendingChequeSaleIds = [];
    const pendingChequeInvoiceNos = [];
    pendingChequePayments.forEach((p) => {
      (p.allocations || []).forEach((a) => {
        if (a.invoice) pendingChequeSaleIds.push(a.invoice);
        if (a.invoiceNo) pendingChequeInvoiceNos.push(a.invoiceNo);
      });
    });

    const cleanupMatch = {
      paymentStatus: "paid",
      status: { $ne: "cancelled" },
      createdAt: { $lt: cutoff }
    };
    if (pendingChequeSaleIds.length > 0) {
      cleanupMatch._id = { $nin: pendingChequeSaleIds };
    }
    if (pendingChequeInvoiceNos.length > 0) {
      cleanupMatch.invoiceNo = { $nin: pendingChequeInvoiceNos };
    }

    // ── Step A: Aggregate ─────────────────────────────────────────────────
    // Group paid sales by YYYY-MM and sum revenue + profit.
    // Profit = sum of (sellingLineTotal - lineTotal) across all batch records.
    const monthlyAgg = await Sale.aggregate([
      {
        $match: cleanupMatch
      },
      {
        $project: {
          month: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          netTotal: 1,
          // profit per sale = sum(sellingLineTotal) – sum(lineTotal) across items
          saleProfit: {
            $subtract: [
              {
                $sum: {
                  $map: {
                    input: "$items",
                    as: "item",
                    in: {
                      $sum: {
                        $map: {
                          input: "$$item.usedBatches",
                          as: "b",
                          in: "$$b.sellingLineTotal"
                        }
                      }
                    }
                  }
                }
              },
              {
                $sum: {
                  $map: {
                    input: "$items",
                    as: "item",
                    in: "$$item.lineTotal"
                  }
                }
              }
            ]
          }
        }
      },
      {
        $group: {
          _id: "$month",
          totalRevenue: { $sum: "$netTotal" },
          totalProfit: { $sum: "$saleProfit" },
          invoiceCount: { $sum: 1 }
        }
      }
    ]);

    if (monthlyAgg.length === 0) {
      return res.json({
        message: "No paid invoices older than 30 days found. Nothing to clean up.",
        deletedCount: 0
      });
    }

    // ── Step B: Upsert into MonthlySalesSnapshot ──────────────────────────
    // Use $inc so multiple cleanups in the same month safely accumulate.
    const upsertOps = monthlyAgg.map((row) => ({
      updateOne: {
        filter: { month: row._id },
        update: {
          $inc: {
            totalRevenue: row.totalRevenue,
            totalProfit: row.totalProfit,
            invoiceCount: row.invoiceCount
          }
        },
        upsert: true
      }
    }));

    await MonthlySalesSnapshot.bulkWrite(upsertOps);

    // ── Step C: Delete only those exact paid invoices (excluding pending-cheque invoices) ──
    const { deletedCount } = await Sale.deleteMany(cleanupMatch);

    return res.json({
      message: `Cleanup complete. ${deletedCount} paid invoice(s) archived and removed.`,
      deletedCount,
      monthsArchived: monthlyAgg.map((r) => r._id)
    });
  } catch (err) {
    console.error("tabletCleanup error:", err);
    return res.status(500).json({ message: err.message || "Cleanup failed" });
  }
};

module.exports = {
  createSale,
  listSales,
  getSale,
  getSaleByInvoice,
  cancelSale,
  getSalePdf,
  tabletCleanup
};
