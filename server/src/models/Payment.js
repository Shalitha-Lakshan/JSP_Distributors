const mongoose = require("mongoose");

const allocationSchema = new mongoose.Schema(
  {
    invoice: { type: mongoose.Schema.Types.ObjectId, ref: "Sale" },
    invoiceNo: { type: String, required: true },
    allocatedAmount: { type: Number, required: true, min: 0 }
  },
  { _id: false }
);

const paymentSchema = new mongoose.Schema(
  {
    paymentNo: { type: String, required: true, unique: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: "Customer", required: true },
    amount: { type: Number, required: true, min: 0 },
    paymentMethod: { type: String, default: "cash" },
    chequeNo: { type: String, trim: true },
    bankName: { type: String, trim: true },
    chequeDate: { type: Date },
    chequeStatus: { type: String, enum: ["pending", "cleared", "returned"] },
    chequeBounceReason: { type: String, trim: true },
    chequeStatusUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    chequeStatusUpdatedAt: { type: Date },
    receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    note: { type: String, trim: true },
    allocations: { type: [allocationSchema], default: [] },
    tripId: { type: mongoose.Schema.Types.ObjectId, ref: "TripSession" },
    idempotencyKey: { type: String, unique: true, sparse: true, trim: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model("Payment", paymentSchema);
