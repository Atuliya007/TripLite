const mongoose = require("mongoose");

const packingItemSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true, select: false },
  trip: { type: mongoose.Schema.Types.ObjectId, ref: "Trip", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  packed: { type: Boolean, default: false },
  category: { type: String, trim: true, maxlength: 60, default: "" },
}, { timestamps: true });

packingItemSchema.index({ owner: 1, trip: 1, createdAt: -1 });

module.exports = mongoose.model("PackingItem", packingItemSchema);
