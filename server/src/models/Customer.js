const mongoose = require("mongoose");

const customerSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String, trim: true },
    address: { type: String, trim: true },
    route: { type: String, trim: true },
    customerType: {
      type: String,
      enum: ["walk-in", "retail", "wholesale", "credit"],
      default: "walk-in"
    },
    creditLimit: { type: Number, default: 0, min: 0 },
    outstandingBalance: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: ["active", "inactive"], default: "active" }
  },
  { timestamps: true }
);

customerSchema.index({ route: 1, status: 1 });
customerSchema.index({ outstandingBalance: -1 });

module.exports = mongoose.model("Customer", customerSchema);
