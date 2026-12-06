const mongoose = require("mongoose");

const savedDestinationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  geonameId: { type: Number, required: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  admin1: { type: String, trim: true, maxlength: 100, default: "" },
  country: { type: String, trim: true, maxlength: 100, default: "" },
  countryCode: { type: String, trim: true, maxlength: 2, default: "" },
  latitude: { type: Number, required: true, min: -90, max: 90 },
  longitude: { type: Number, required: true, min: -180, max: 180 },
}, { timestamps: true });
savedDestinationSchema.index({ user: 1, geonameId: 1 }, { unique: true });
module.exports = mongoose.model("SavedDestination", savedDestinationSchema);
