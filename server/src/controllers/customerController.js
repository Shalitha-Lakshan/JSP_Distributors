const Customer = require("../models/Customer");
const Sale = require("../models/Sale");
const Payment = require("../models/Payment");
const Return = require("../models/Return");

const createCustomer = async (req, res) => {
  try {
    const isRep = req.user && req.user.role === "rep";
    const { name, phone, address, route, customerType, creditLimit, status } = req.body;

    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ message: "Customer name is required" });
    }

    // Role-aware security payload
    const payload = {
      name: name.trim(),
      phone: phone && typeof phone === "string" ? phone.trim() : undefined,
      address: address && typeof address === "string" ? address.trim() : undefined,
      route: route && typeof route === "string" ? route.trim() : undefined,
      customerType: ["walk-in", "retail", "wholesale", "credit"].includes(customerType)
        ? customerType
        : "walk-in",
      // Reps cannot alter status or assign credit limit on creation
      status: isRep ? "active" : (status || "active"),
      creditLimit: isRep ? 0 : Math.max(0, Number(creditLimit || 0)),
      // Financial balance cannot be initialized with arbitrary debt from client
      outstandingBalance: 0
    };

    const customer = await Customer.create(payload);
    return res.status(201).json(customer);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to create customer" });
  }
};

const listCustomers = async (_req, res) => {
  const customers = await Customer.find().sort({ createdAt: -1 });
  return res.json(customers);
};

const getCustomer = async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) {
    return res.status(404).json({ message: "Customer not found" });
  }
  return res.json(customer);
};

const updateCustomer = async (req, res) => {
  try {
    const isRep = req.user && req.user.role === "rep";
    const { name, phone, address, route, customerType, creditLimit, status } = req.body;

    const allowedUpdates = {};

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({ message: "Customer name cannot be empty" });
      }
      allowedUpdates.name = name.trim();
    }

    if (phone !== undefined) {
      allowedUpdates.phone = typeof phone === "string" ? phone.trim() : "";
    }

    if (address !== undefined) {
      allowedUpdates.address = typeof address === "string" ? address.trim() : "";
    }

    if (route !== undefined) {
      allowedUpdates.route = typeof route === "string" ? route.trim() : "";
    }

    if (customerType !== undefined) {
      if (!["walk-in", "retail", "wholesale", "credit"].includes(customerType)) {
        return res.status(400).json({ message: "Invalid customer type" });
      }
      allowedUpdates.customerType = customerType;
    }

    // Manager / Admin privileged administrative fields
    if (!isRep) {
      if (status !== undefined) {
        if (!["active", "inactive"].includes(status)) {
          return res.status(400).json({ message: "Invalid status value" });
        }
        allowedUpdates.status = status;
      }
      if (creditLimit !== undefined) {
        allowedUpdates.creditLimit = Math.max(0, Number(creditLimit || 0));
      }
    }

    // NOTE: outstandingBalance is strictly forbidden from manual client update for ALL roles.
    // Outstanding balance must only be adjusted via Sales & Payment ledger transactions.

    const customer = await Customer.findByIdAndUpdate(req.params.id, allowedUpdates, {
      new: true,
      runValidators: true
    });

    if (!customer) {
      return res.status(404).json({ message: "Customer not found" });
    }
    return res.json(customer);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to update customer" });
  }
};

const deleteCustomer = async (req, res) => {
  const customer = await Customer.findByIdAndDelete(req.params.id);
  if (!customer) {
    return res.status(404).json({ message: "Customer not found" });
  }
  return res.json({ message: "Deleted" });
};

const round2 = (val) => Math.round(Number(val || 0) * 100) / 100;

const getLedger = async (req, res) => {
  const customer = await Customer.findById(req.params.id);
  if (!customer) {
    return res.status(404).json({ message: "Customer not found" });
  }

  const [sales, payments, returns] = await Promise.all([
    Sale.find({ customer: customer._id, status: { $ne: "cancelled" } })
      .select("invoiceNo orderTotal discount returnTotal netTotal paidAmount dueAmount returns createdAt paymentStatus")
      .sort({ createdAt: 1 }),
    Payment.find({ customer: customer._id, status: { $ne: "voided" } })
      .select(
        "paymentNo amount paymentMethod createdAt updatedAt note chequeNo chequeStatus chequeBounceReason chequeStatusUpdatedAt"
      )
      .sort({ createdAt: 1 }),
    Return.find({
      customer: customer._id,
      collectionStatus: { $nin: ["voided", "proposed"] }
    })
      .select("invoiceNo saleId returnSource returnTotal createdAt status")
      .sort({ createdAt: 1 })
  ]);

  // Track return IDs and sales that already deducted returns inside sale.netTotal
  // so market returns on an invoice are NEVER double-credited in the ledger.
  const embeddedReturnIds = new Set();
  const salesWithEmbeddedReturns = new Map();
  sales.forEach((sale) => {
    if (Number(sale.returnTotal || 0) > 0) {
      salesWithEmbeddedReturns.set(sale._id.toString(), sale);
    }
    (sale.returns || []).forEach((r) => {
      if (r.returnId) {
        embeddedReturnIds.add(r.returnId.toString());
      }
    });
  });

  const entries = [];

  sales.forEach((sale) => {
    entries.push({
      date: sale.createdAt,
      ref: sale.invoiceNo,
      description: `Invoice ${sale.invoiceNo}`,
      debit: round2(sale.netTotal || 0),
      credit: 0,
      type: "sale",
      paymentStatus: sale.paymentStatus
    });
  });

  payments.forEach((payment) => {
    entries.push({
      date: payment.createdAt,
      ref: payment.paymentNo,
      description: `Payment ${payment.paymentNo}`,
      debit: 0,
      credit: round2(payment.amount || 0),
      type: "payment",
      paymentMethod: payment.paymentMethod,
      chequeStatus: payment.chequeStatus,
      note: payment.note
    });

    if (payment.paymentMethod === "cheque" && payment.chequeStatus === "returned") {
      entries.push({
        date: payment.chequeStatusUpdatedAt || payment.updatedAt || payment.createdAt,
        ref: payment.paymentNo,
        description: `Cheque Returned (${payment.chequeNo || payment.paymentNo})${
          payment.chequeBounceReason ? ` - ${payment.chequeBounceReason}` : ""
        }`,
        debit: round2(payment.amount || 0),
        credit: 0,
        type: "cheque_return",
        paymentMethod: payment.paymentMethod,
        chequeStatus: payment.chequeStatus
      });
    }
  });

  returns.forEach((ret) => {
    // Booking & delivery returns, plus any return explicitly linked inside sale.returns[],
    // were already subtracted when computing sale.netTotal.
    if (
      ret.returnSource === "booking" ||
      ret.returnSource === "delivery" ||
      embeddedReturnIds.has(ret._id.toString())
    ) {
      return;
    }

    // Defensive check for legacy direct POS returns created simultaneously with a sale that has returnTotal > 0
    if (ret.saleId) {
      const linkedSale = salesWithEmbeddedReturns.get(ret.saleId.toString());
      if (linkedSale) {
        const diffMs = Math.abs(new Date(ret.createdAt).getTime() - new Date(linkedSale.createdAt).getTime());
        if (diffMs < 10000) {
          return;
        }
      }
    }

    entries.push({
      date: ret.createdAt,
      ref: ret.invoiceNo,
      description: `Customer Return (Inv #${ret.invoiceNo})`,
      debit: 0,
      credit: round2(ret.returnTotal || 0),
      type: "return"
    });
  });

  entries.sort((a, b) => new Date(a.date) - new Date(b.date));

  let runningBalance = 0;
  const ledger = entries.map((entry) => {
    runningBalance = round2(runningBalance + (entry.debit || 0) - (entry.credit || 0));
    return { ...entry, balance: runningBalance };
  });

  const totals = {
    totalDebit: round2(ledger.reduce((sum, row) => sum + (row.debit || 0), 0)),
    totalCredit: round2(ledger.reduce((sum, row) => sum + (row.credit || 0), 0)),
    closingBalance: runningBalance
  };

  return res.json({
    customer: {
      id: customer._id,
      name: customer.name,
      phone: customer.phone,
      address: customer.address,
      route: customer.route,
      customerType: customer.customerType,
      creditLimit: customer.creditLimit || 0,
      outstandingBalance: customer.outstandingBalance
    },
    ledger,
    totals
  });
};

const getUnpaidInvoices = async (req, res) => {
  try {
    const customer = await Customer.findById(req.params.id);
    if (!customer) {
      return res.status(404).json({ message: "Customer not found" });
    }

    const unpaidSales = await Sale.find({
      customer: customer._id,
      status: "active",
      paymentStatus: { $in: ["credit", "partial"] },
      dueAmount: { $gt: 0 }
    })
      .select("invoiceNo orderId netTotal paidAmount dueAmount createdAt paymentStatus")
      .populate("orderId", "orderNo")
      .sort({ createdAt: 1 });

    return res.json(unpaidSales);
  } catch (err) {
    return res.status(500).json({ message: err.message || "Failed to fetch unpaid invoices" });
  }
};

module.exports = {
  createCustomer,
  listCustomers,
  getCustomer,
  updateCustomer,
  deleteCustomer,
  getLedger,
  getUnpaidInvoices
};
