const mongoose = require("mongoose");

const invitationSchema = new mongoose.Schema({
  pairKey: { type: String, required: true, unique: true },
  sender: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  receiver: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  status: {
    type: String,
    enum: ["pending", "accepted", "rejected", "cancelled"],
    required: true,
    default: "pending",
    index: true,
  },
}, { timestamps: true });

invitationSchema.index({ receiver: 1, status: 1, createdAt: -1 });
invitationSchema.index({ sender: 1, status: 1, createdAt: -1 });

invitationSchema.pre("validate", function validateParticipants(next) {
  if (String(this.sender) === String(this.receiver)) {
    this.invalidate("receiver", "Users cannot invite themselves.");
  }
  next();
});

module.exports = mongoose.model("Invitation", invitationSchema);
