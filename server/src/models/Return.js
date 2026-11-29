const mongoose = require("mongoose");

const returnItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product" },
    itemCode: { type: String, required: true },
    itemName: { type: String, required: true },
    productName: { type: String, trim: true },
    supplier: { type: String, trim: true },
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
    status: {
      type: String,
      enum: ["pending", "dispatched"],
      default: "pending"
    },
    inspectionStatus: {
      type: String,
      enum: ["pending_inspection", "approved", "rejected"],
      default: "pending_inspection"
    },
    approvedResellableQty: { type: Number, default: 0, min: 0 },
    rejectedQty: { type: Number, default: 0, min: 0 },
    rejectionReason: { type: String, trim: true },
    inspectedAt: { type: Date },
    inspectedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    stockBatchId: { type: mongoose.Schema.Types.ObjectId, ref: "StockBatch" },
    supplierInvoiceNo: { type: String },
    dispatchedAt: { type: Date },
    handoverStatus: {
      type: String,
      enum: ["pending_handover", "partially_received", "received"],
      default: "pending_handover"
    },
    warehouseReceivedQty: { type: Number, default: 0, min: 0 },
    warehouseReceivedAt: { type: Date },
    warehouseReceivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    handoverNotes: { type: String, trim: true }
  },
  { _id: false }
);

const returnSchema = new mongoose.Schema(
  {
    orderId: { type: mongoose.Schema.Types.ObjectId, ref: "Order" },
    orderNo: { type: String, trim: true },
    saleId: { type: mongoose.Schema.Types.ObjectId, ref: "Sale" },
    invoiceNo: { type: String, required: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer" },
    cashier: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    tripId: { type: mongoose.Schema.Types.ObjectId, ref: "TripSession" },
    returnSource: {
      type: String,
      enum: ["booking", "delivery", "direct"],
      default: "direct"
    },
    collectionStatus: {
      type: String,
      enum: ["proposed", "collected", "voided"],
      default: "collected"
    },
    collectedAt: { type: Date, default: Date.now },
    items: { type: [returnItemSchema], default: [] },
    returnTotal: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ["pending", "dispatched"],
      default: "pending"
    },
    handoverStatus: {
      type: String,
      enum: ["pending_handover", "partially_received", "received"],
      default: "pending_handover"
    },
    warehouseReceivedAt: { type: Date },
    warehouseReceivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    handoverNotes: { type: String, trim: true },
    inspectionStatus: {
      type: String,
      enum: ["pending_inspection", "partially_approved", "approved", "rejected"],
      default: "pending_inspection"
    },
    inspectedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    inspectedAt: { type: Date },
    inspectionNotes: { type: String, trim: true },
    financialAdjustmentRef: { type: String, trim: true },
    financialAdjustmentStatus: {
      type: String,
      enum: ["pending", "applied", "voided"],
      default: "pending"
    },
    supplierInvoiceNo: { type: String },
    dispatchedAt: { type: Date },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
  },
  { timestamps: true }
);

// High performance indexes for active trip queries and provenance tracking
returnSchema.index({ tripId: 1, collectionStatus: 1 });
returnSchema.index({ cashier: 1, tripId: 1 });
returnSchema.index({ orderId: 1 });
returnSchema.index({ saleId: 1 });
returnSchema.index({ createdAt: -1 });

module.exports = mongoose.model("Return", returnSchema);
