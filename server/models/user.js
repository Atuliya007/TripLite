const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      unique: true,
      index: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    profileImage: {
      type: String,
      default: null,
      match: /^\/api\/profile-image\/[a-f0-9-]+\.(?:jpg|png|webp|gif)$/,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("User", userSchema);
