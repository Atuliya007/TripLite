const mongoose = require("mongoose");

const expenseSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true, select: false },
  trip: { type: mongoose.Schema.Types.ObjectId, ref: "Trip", default: null, index: true },
  description: { type: String, required: true, trim: true, maxlength: 100 },
  amount: { type: Number, required: true, min: 0.01 },
  category: { type: String, required: true, enum: ["Transport", "Accommodation", "Food", "Activities", "Shopping", "Other"] },
}, { timestamps: true });

expenseSchema.index({ owner: 1, createdAt: -1 });
expenseSchema.index({ owner: 1, trip: 1 });

module.exports = mongoose.model("Expense", expenseSchema);
