const mongoose = require("mongoose");

const purchaseOrderItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: "Product", required: true },
    itemCode: { type: String, required: true, trim: true },
    productName: { type: String, required: true, trim: true },
    variant: { type: String, trim: true, default: "" },
    currentStock: { type: Number, default: 0, min: 0 },
    reorderLevel: { type: Number, default: 0, min: 0 },
    pendingOrderDemand: { type: Number, default: 0, min: 0 },
    suggestedQty: { type: Number, default: 0, min: 0 },
    orderQty: { type: Number, required: true, min: 1 },
    receivedQty: { type: Number, default: 0, min: 0 },
    unitBillingPrice: { type: Number, default: 0, min: 0 },
    unitSellingPrice: { type: Number, default: 0, min: 0 },
    lineTotal: { type: Number, default: 0, min: 0 },
    expiryDate: { type: Date },
    createdBatchId: { type: mongoose.Schema.Types.ObjectId, ref: "StockBatch" }
  },
  { _id: false }
);

const purchaseOrderSchema = new mongoose.Schema(
  {
    poNo: { type: String, required: true, unique: true, trim: true },
    supplier: {
      type: String,
      enum: ["Ruhunu Foods", "Gajamuthu Foods"],
      required: true
    },
    items: { type: [purchaseOrderItemSchema], default: [] },
    totalAmount: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ["draft", "sent", "received", "cancelled"],
      default: "draft"
    },
    receivingInProgress: { type: Boolean, default: false },
    notes: { type: String, trim: true, default: "" },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    sentAt: { type: Date },
    receivedAt: { type: Date },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" }
  },
  { timestamps: true }
);

purchaseOrderSchema.index({ supplier: 1, status: 1, createdAt: -1 });
purchaseOrderSchema.index({ createdAt: -1 });

module.exports = mongoose.model("PurchaseOrder", purchaseOrderSchema);

