const Payment = require("../models/Payment");
const Customer = require("../models/Customer");
const Sale = require("../models/Sale");
const Order = require("../models/Order");

const receivePayment = async (req, res) => {
  try {
    const {
      customer,
      amount,
      paymentMethod = "cash",
      allocations = [],
      chequeNo,
      bankName,
      chequeDate,
      chequeStatus,
      note,
      idempotencyKey
    } = req.body;

    // 1. Idempotency Check: prevent duplicate financial transactions on network retries
    if (idempotencyKey && typeof idempotencyKey === "string" && idempotencyKey.trim()) {
      const existingPayment = await Payment.findOne({ idempotencyKey: idempotencyKey.trim() })
        .populate("customer", "name phone address")
        .populate("receivedBy", "name");
      if (existingPayment) {
        return res.status(200).json(existingPayment);
      }
    }

    // 2. Validate Customer
    if (!customer) {
      return res.status(400).json({ message: "Customer is required" });
    }

    const customerDoc = await Customer.findById(customer);
    if (!customerDoc) {
      return res.status(404).json({ message: "Customer not found" });
    }

    // 3. Validate Amount
    const numericAmount = Number(amount);
    if (isNaN(numericAmount) || numericAmount <= 0) {
      return res.status(400).json({ message: "Payment amount must be greater than 0" });
    }

    // 4. Validate Active Trip for Sales Reps
    const TripSession = require("../models/TripSession");
    const activeTrip = await TripSession.findOne({
      rep: req.user?._id,
      status: "active"
    });

    if (req.user?.role === "rep" && !activeTrip) {
      return res.status(400).json({
        message: "An active route trip is required to collect payments. Please start a trip before receiving payments."
      });
    }

    // 5. Validate Cheque Details
    if (paymentMethod === "cheque") {
      if (!chequeNo || typeof chequeNo !== "string" || !chequeNo.trim()) {
        return res.status(400).json({ message: "Cheque number is required for cheque payments." });
      }
      if (!bankName || typeof bankName !== "string" || !bankName.trim()) {
        return res.status(400).json({ message: "Bank name is required for cheque payments." });
      }
    }

    // 6. Validate Invoice Allocations
    const processedAllocations = [];
    if (allocations && Array.isArray(allocations) && allocations.length > 0) {
      let totalAllocated = 0;

      for (const alloc of allocations) {
        if (!alloc.invoice || !alloc.allocatedAmount) continue;

        const allocAmt = Number(alloc.allocatedAmount);
        if (isNaN(allocAmt) || allocAmt <= 0) {
          return res.status(400).json({ message: "Allocated amount on each invoice must be greater than 0." });
        }

        totalAllocated += allocAmt;

        const sale = await Sale.findById(alloc.invoice);
        if (!sale) {
          return res.status(404).json({ message: `Invoice not found for ID: ${alloc.invoice}` });
        }

        if (String(sale.customer) !== String(customerDoc._id)) {
          return res.status(400).json({
            message: `Invoice ${sale.invoiceNo} does not belong to the selected customer.`
          });
        }

        if (allocAmt > sale.dueAmount) {
          return res.status(400).json({
            message: `Allocated amount (Rs. ${allocAmt}) exceeds the outstanding balance (Rs. ${sale.dueAmount}) on invoice ${sale.invoiceNo}.`
          });
        }

        processedAllocations.push({
          saleDoc: sale,
          invoiceId: sale._id,
          invoiceNo: sale.invoiceNo,
          allocatedAmount: allocAmt
        });
      }

      if (totalAllocated > numericAmount) {
        return res.status(400).json({
          message: `Total allocated amount (Rs. ${totalAllocated.toFixed(2)}) cannot exceed the payment amount received (Rs. ${numericAmount.toFixed(2)}).`
        });
      }
    }

    // 7. Prepare Payment Document Data
    const paymentData = {
      paymentNo: `PAY-${Date.now()}`,
      customer: customerDoc._id,
      amount: numericAmount,
      paymentMethod,
      receivedBy: req.user?._id,
      note: note && typeof note === "string" ? note.trim() : undefined,
      idempotencyKey: idempotencyKey && typeof idempotencyKey === "string" ? idempotencyKey.trim() : undefined
    };

    if (activeTrip) {
      paymentData.tripId = activeTrip._id;
    }

    if (paymentMethod === "cheque") {
      paymentData.chequeNo = chequeNo.trim();
      paymentData.bankName = bankName.trim();
      paymentData.chequeDate = chequeDate ? new Date(chequeDate) : new Date();
      const canSetClearedAtEntry =
        req.user?.role === "admin" || req.user?.role === "manager";
      paymentData.chequeStatus =
        canSetClearedAtEntry && chequeStatus === "cleared" ? "cleared" : "pending";
    }

    // 8. Apply Invoice Allocations to Sales and Orders
    if (processedAllocations.length > 0) {
      paymentData.allocations = [];
      for (const item of processedAllocations) {
        const sale = item.saleDoc;
        const allocAmt = item.allocatedAmount;

        sale.dueAmount = Math.max(sale.dueAmount - allocAmt, 0);
        sale.paidAmount = (sale.paidAmount || 0) + allocAmt;
        sale.paymentStatus = sale.dueAmount <= 0 ? "paid" : "partial";
        await sale.save();

        if (sale.orderId) {
          const order = await Order.findById(sale.orderId);
          if (order) {
            order.dueAmount = Math.max(order.dueAmount - allocAmt, 0);
            order.paidAmount = (order.paidAmount || 0) + allocAmt;
            order.paymentStatus = sale.paymentStatus;
            await order.save();
          }
        }

        paymentData.allocations.push({
          invoice: sale._id,
          invoiceNo: sale.invoiceNo,
          allocatedAmount: allocAmt
        });
      }
    }

    // 9. Persist Payment Record
    const payment = await Payment.create(paymentData);

    // 10. Update Active Trip Session Expected Collections
    if (activeTrip) {
      activeTrip.paymentsCollected.push(payment._id);
      if (paymentMethod === "cash") {
        activeTrip.expectedCollections.cash =
          (activeTrip.expectedCollections.cash || 0) + numericAmount;
      } else if (paymentMethod === "cheque") {
        activeTrip.expectedCollections.cheque =
          (activeTrip.expectedCollections.cheque || 0) + numericAmount;
      }
      await activeTrip.save();
    }

    // 11. Update Authoritative Customer Outstanding Balance
    const nextBalance = Math.max((customerDoc.outstandingBalance || 0) - numericAmount, 0);
    customerDoc.outstandingBalance = nextBalance;
    await customerDoc.save();

    // Populate customer details for immediate mobile receipt rendering
    const populatedPayment = await Payment.findById(payment._id)
      .populate("customer", "name phone address customerType")
      .populate("receivedBy", "name")
      .populate("tripId", "tripNo route");

    return res.status(201).json(populatedPayment || payment);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to process payment." });
  }
};

const round2 = (val) => Math.round(Number(val || 0) * 100) / 100;

const getPayment = async (req, res) => {
  try {
    const payment = await Payment.findById(req.params.id)
      .populate("customer", "name phone address customerType")
      .populate("receivedBy", "name")
      .populate("chequeStatusUpdatedBy", "name")
      .populate("tripId", "tripNo route");

    if (!payment) {
      return res.status(404).json({ message: "Payment not found" });
    }

    if (
      req.user?.role === "rep" &&
      String(payment.receivedBy?._id || payment.receivedBy) !== String(req.user._id)
    ) {
      return res.status(403).json({ message: "Forbidden: Not your payment record." });
    }

    return res.json(payment);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to fetch payment." });
  }
};

const updateChequeStatus = async (req, res) => {
  try {
    const targetStatus = (req.body?.chequeStatus || req.body?.status || "").trim().toLowerCase();
    const bounceReason = (req.body?.bounceReason || req.body?.reason || "").trim();

    if (!["cleared", "returned"].includes(targetStatus)) {
      return res.status(400).json({
        message: "Invalid cheque status. Allowed values are 'cleared' or 'returned'."
      });
    }

    const payment = await Payment.findById(req.params.id);
    if (!payment) {
      return res.status(404).json({ message: "Payment not found" });
    }

    if (payment.status === "voided") {
      return res.status(400).json({
        message: "Cannot update cheque status because this payment was voided (linked sale cancelled)."
      });
    }

    if (payment.paymentMethod !== "cheque") {
      return res.status(400).json({
        message: "Cheque status can only be updated for cheque payments."
      });
    }

    // Block cheque status updates if all allocated invoices have already been cancelled
    const precheckAllocs = payment.allocations || [];
    if (precheckAllocs.length > 0) {
      const resolvedSales = [];
      for (const alloc of precheckAllocs) {
        const s = alloc.invoice
          ? await Sale.findById(alloc.invoice).select("status invoiceNo")
          : alloc.invoiceNo
          ? await Sale.findOne({ invoiceNo: alloc.invoiceNo }).select("status invoiceNo")
          : null;
        if (s) resolvedSales.push(s);
      }
      if (resolvedSales.length > 0 && resolvedSales.every((s) => s.status === "cancelled")) {
        return res.status(400).json({
          message: "Cannot update cheque status because all linked sales have been cancelled."
        });
      }
    }

    const currentStatus = payment.chequeStatus || "pending";
    if (currentStatus === "returned") {
      return res.status(400).json({
        message: "This cheque has already been marked as returned (bounced) and cannot be modified further."
      });
    }

    if (currentStatus !== "pending") {
      return res.status(400).json({
        message: `Only pending cheques can be updated. This cheque is already ${currentStatus}.`
      });
    }

    if (targetStatus === "returned" && !bounceReason) {
      return res.status(400).json({
        message: "Bounce reason is required when marking a cheque as returned."
      });
    }

    const now = new Date();
    const updateSet = {
      chequeStatus: targetStatus,
      chequeStatusUpdatedBy: req.user?._id,
      chequeStatusUpdatedAt: now
    };
    if (targetStatus === "returned") {
      updateSet.chequeBounceReason = bounceReason;
    }

    // Atomic state lock to prevent duplicate bounce reversals under concurrent requests
    const lockedPayment = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        paymentMethod: "cheque",
        status: { $ne: "voided" },
        $or: [
          { chequeStatus: "pending" },
          { chequeStatus: { $exists: false } },
          { chequeStatus: null }
        ]
      },
      { $set: updateSet },
      { new: true }
    );

    if (!lockedPayment) {
      const latest = await Payment.findById(payment._id);
      if (latest?.status === "voided") {
        return res.status(400).json({
          message: "Cannot update cheque status because this payment was voided."
        });
      }
      if (latest?.chequeStatus === "returned") {
        return res.status(400).json({
          message: "This cheque has already been marked as returned (bounced) and cannot be modified further."
        });
      }
      return res.status(409).json({
        message: `Cheque status was already changed to '${latest?.chequeStatus || "unknown"}'.`
      });
    }

    // If bounced/returned, reverse customer balance, re-open allocated invoices, and adjust active trip expected cheque
    if (targetStatus === "returned") {
      let customerIncApplied = 0;
      const mutatedSales = [];
      const mutatedOrders = [];
      let tripChequeRollback = null;

      try {
        const paymentAmount = round2(lockedPayment.amount || 0);
        const allocs = lockedPayment.allocations || [];

        // Compute reversal amount excluding any cancelled allocated sales
        let effectiveBounceAmount = paymentAmount;
        if (allocs.length > 0) {
          let cancelledAllocSum = 0;
          for (const alloc of allocs) {
            const allocAmt = round2(alloc.allocatedAmount || 0);
            if (allocAmt <= 0) continue;
            const sale = alloc.invoice
              ? await Sale.findById(alloc.invoice)
              : alloc.invoiceNo
              ? await Sale.findOne({ invoiceNo: alloc.invoiceNo })
              : null;
            if (sale && sale.status === "cancelled") {
              cancelledAllocSum = round2(cancelledAllocSum + allocAmt);
            }
          }
          effectiveBounceAmount = Math.max(0, round2(paymentAmount - cancelledAllocSum));
        }

        if (lockedPayment.customer && effectiveBounceAmount > 0) {
          await Customer.findByIdAndUpdate(lockedPayment.customer, {
            $inc: { outstandingBalance: effectiveBounceAmount }
          });
          customerIncApplied = effectiveBounceAmount;
        }

        for (const alloc of allocs) {
          const allocAmt = round2(alloc.allocatedAmount || 0);
          if (allocAmt <= 0) continue;

          const sale = alloc.invoice
            ? await Sale.findById(alloc.invoice)
            : alloc.invoiceNo
            ? await Sale.findOne({ invoiceNo: alloc.invoiceNo })
            : null;

          if (!sale || sale.status === "cancelled") {
            continue;
          }

          const prevSaleState = {
            _id: sale._id,
            paidAmount: sale.paidAmount,
            dueAmount: sale.dueAmount,
            paymentStatus: sale.paymentStatus
          };

          const nextPaid = Math.max(0, round2((sale.paidAmount || 0) - allocAmt));
          const maxDue = round2(sale.netTotal || 0);
          const nextDue = Math.min(maxDue, round2((sale.dueAmount || 0) + allocAmt));

          let nextPaymentStatus = "paid";
          if (nextDue > 0) {
            nextPaymentStatus = nextPaid > 0 ? "partial" : "credit";
          }

          sale.paidAmount = nextPaid;
          sale.dueAmount = nextDue;
          sale.paymentStatus = nextPaymentStatus;
          await sale.save();
          mutatedSales.push(prevSaleState);

          if (sale.orderId) {
            const linkedOrder = await Order.findById(sale.orderId);
            if (linkedOrder && linkedOrder.orderStatus !== "cancelled") {
              const prevOrderState = {
                _id: linkedOrder._id,
                paidAmount: linkedOrder.paidAmount,
                dueAmount: linkedOrder.dueAmount,
                paymentStatus: linkedOrder.paymentStatus
              };
              linkedOrder.paidAmount = nextPaid;
              linkedOrder.dueAmount = nextDue;
              linkedOrder.paymentStatus = nextPaymentStatus;
              await linkedOrder.save();
              mutatedOrders.push(prevOrderState);
            }
          }
        }

        // Adjust active trip expected cheque collections if this cheque bounced during an active trip
        if (lockedPayment.tripId && paymentAmount > 0) {
          const TripSession = require("../models/TripSession");
          const tripDoc = await TripSession.findById(lockedPayment.tripId);
          if (tripDoc && tripDoc.status === "active") {
            const prevCheque = Number(tripDoc.expectedCollections?.cheque || 0);
            tripDoc.expectedCollections.cheque = Math.max(0, round2(prevCheque - paymentAmount));
            await tripDoc.save();
            tripChequeRollback = { tripId: tripDoc._id, prevCheque };
          }
        }
      } catch (reversalErr) {
        // Full rollback of all partial side effects if reversal throws
        for (const prevOrder of mutatedOrders) {
          try {
            await Order.findByIdAndUpdate(prevOrder._id, {
              $set: {
                paidAmount: prevOrder.paidAmount,
                dueAmount: prevOrder.dueAmount,
                paymentStatus: prevOrder.paymentStatus
              }
            });
          } catch {}
        }
        for (const prevSale of mutatedSales) {
          try {
            await Sale.findByIdAndUpdate(prevSale._id, {
              $set: {
                paidAmount: prevSale.paidAmount,
                dueAmount: prevSale.dueAmount,
                paymentStatus: prevSale.paymentStatus
              }
            });
          } catch {}
        }
        if (customerIncApplied > 0 && lockedPayment.customer) {
          try {
            const cust = await Customer.findById(lockedPayment.customer);
            if (cust) {
              cust.outstandingBalance = Math.max(0, round2((cust.outstandingBalance || 0) - customerIncApplied));
              await cust.save();
            }
          } catch {}
        }
        if (tripChequeRollback) {
          try {
            const TripSession = require("../models/TripSession");
            await TripSession.findByIdAndUpdate(tripChequeRollback.tripId, {
              $set: { "expectedCollections.cheque": tripChequeRollback.prevCheque }
            });
          } catch {}
        }
        await Payment.findByIdAndUpdate(payment._id, {
          $set: { chequeStatus: "pending" },
          $unset: {
            chequeBounceReason: 1,
            chequeStatusUpdatedBy: 1,
            chequeStatusUpdatedAt: 1
          }
        });
        throw reversalErr;
      }
    }

    const populatedPayment = await Payment.findById(lockedPayment._id)
      .populate("customer", "name phone address customerType outstandingBalance")
      .populate("receivedBy", "name")
      .populate("chequeStatusUpdatedBy", "name")
      .populate("tripId", "tripNo route");

    return res.json(populatedPayment || lockedPayment);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to update cheque status." });
  }
};

const listPayments = async (req, res) => {
  const filter = { status: { $ne: "voided" } };

  if (req.user?.role === "rep" || req.query.mine === "true") {
    filter.receivedBy = req.user?._id;

    if (req.query.scope !== "all") {
      const TripSession = require("../models/TripSession");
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
  }

  // Optional Sri Lanka (+05:30) date-window filter
  if (req.query.from || req.query.to) {
    const { getSriLankaRangeBounds } = require("../utils/sriLankaDate");
    const { start, end } = getSriLankaRangeBounds(req.query.from, req.query.to);
    filter.createdAt = {};
    if (start) filter.createdAt.$gte = start;
    if (end) filter.createdAt.$lte = end;
  }

  let query = Payment.find(filter)
    .sort({ createdAt: -1 })
    .populate("customer", "name phone")
    .populate("receivedBy", "name")
    .populate("chequeStatusUpdatedBy", "name");

  // Optional pagination (fully backward-compatible when omitted)
  const limitNum = req.query.limit !== undefined ? Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500) : null;
  const pageNum = req.query.page !== undefined ? Math.max(parseInt(req.query.page, 10) || 1, 1) : 1;
  if (limitNum) {
    query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
  }

  const payments = await query;
  return res.json(payments);
};

const listPaymentsByCustomer = async (req, res) => {
  const filter = {
    customer: req.params.customerId,
    status: { $ne: "voided" }
  };
  if (req.user?.role === "rep") {
    filter.receivedBy = req.user._id;
  }

  // Optional Sri Lanka (+05:30) date-window filter
  if (req.query.from || req.query.to) {
    const { getSriLankaRangeBounds } = require("../utils/sriLankaDate");
    const { start, end } = getSriLankaRangeBounds(req.query.from, req.query.to);
    filter.createdAt = {};
    if (start) filter.createdAt.$gte = start;
    if (end) filter.createdAt.$lte = end;
  }

  let query = Payment.find(filter)
    .sort({ createdAt: -1 })
    .populate("customer", "name phone")
    .populate("receivedBy", "name")
    .populate("chequeStatusUpdatedBy", "name");

  // Optional pagination (fully backward-compatible when omitted)
  const limitNum = req.query.limit !== undefined ? Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500) : null;
  const pageNum = req.query.page !== undefined ? Math.max(parseInt(req.query.page, 10) || 1, 1) : 1;
  if (limitNum) {
    query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
  }

  const payments = await query;
  return res.json(payments);
};

module.exports = {
  receivePayment,
  getPayment,
  listPayments,
  listPaymentsByCustomer,
  updateChequeStatus
};
