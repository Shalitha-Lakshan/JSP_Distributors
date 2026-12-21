const mongoose = require("mongoose");

const orderItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
    itemCode: { type: String, required: true },
    itemName: { type: String, required: true },
    quantity: { type: Number, required: true, min: 0 },
    unitPrice: { type: Number, required: true, min: 0 },
    billingPrice: { type: Number, min: 0 },
    sellingPrice: { type: Number, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
    usedBatches: {
      type: [
        {
          batchId: { type: mongoose.Schema.Types.ObjectId, ref: "StockBatch" },
          batchNo: { type: String, required: true },
          qty: { type: Number, required: true, min: 0 },
          billingPrice: { type: Number, required: true, min: 0 },
          sellingPrice: { type: Number, min: 0 },
          lineTotal: { type: Number, required: true, min: 0 },
          sellingLineTotal: { type: Number, min: 0 }
        }
      ],
      default: []
    }
  },
  { _id: false }
);

const returnItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    itemCode: { type: String, required: true },
    itemName: { type: String, required: true },
    quantity: { type: Number, required: true, min: 0 },
    returnPrice: { type: Number, required: true, min: 0 },
    returnTotal: { type: Number, required: true, min: 0 },
    condition: {
      type: String,
      enum: ["resellable", "damaged", "expired"],
      default: "resellable"
    },
    originalInvoiceNo: { type: String, trim: true },
    reason: { type: String, trim: true },
    collectionStatus: {
      type: String,
      enum: ["proposed", "collected", "voided"],
      default: "proposed"
    },
    collectionConfirmed: { type: Boolean, default: false },
    returnId: { type: mongoose.Schema.Types.ObjectId, ref: "Return" },
    collectedAt: { type: Date }
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNo: { type: String, required: true, unique: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", default: null },
    cashier: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    items: { type: [orderItemSchema], default: [] },
    returns: { type: [returnItemSchema], default: [] },
    returnItems: { type: [returnItemSchema], default: [] },
    orderTotal: { type: Number, required: true, min: 0 },
    returnTotal: { type: Number, default: 0, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    discountPercent: { type: Number, default: 0, min: 0, max: 100 },
    netTotal: { type: Number, required: true, min: 0 },
    paidAmount: { type: Number, default: 0, min: 0 },
    dueAmount: { type: Number, default: 0, min: 0 },
    orderStatus: {
      type: String,
      enum: ["pending_delivery", "delivered", "cancelled"],
      default: "pending_delivery"
    },
    deliveryInProgress: { type: Boolean, default: false },
    paymentStatus: {
      type: String,
      enum: ["not_collected", "paid", "partial", "credit"],
      default: "not_collected"
    },
    paymentMethod: {
      type: String,
      enum: ["cash", "credit", "cheque", "not_collected"],
      default: "not_collected"
    },
    chequeBank: { type: String, trim: true },
    chequeNo: { type: String, trim: true },
    chequeDate: { type: Date },
    stockReserved: { type: Boolean, default: false },
    packingStatus: {
      type: String,
      enum: ["not_started", "packing", "packed"],
      default: "not_started"
    },
    cancellationReason: { type: String, trim: true },
    cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    cancelledAt: { type: Date },
    deliveryDate: { type: Date },
    saleId: { type: mongoose.Schema.Types.ObjectId, ref: "Sale" },
    tripId: { type: mongoose.Schema.Types.ObjectId, ref: "TripSession" },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true }
  },
  { timestamps: true }
);

orderSchema.index({ tripId: 1, orderStatus: 1, createdAt: -1 });
orderSchema.index({ orderStatus: 1, createdAt: -1 });
orderSchema.index({ customer: 1, createdAt: -1 });

module.exports = mongoose.model("Order", orderSchema);
