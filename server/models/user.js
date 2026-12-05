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
    username: {
      type: String,
      trim: true,
      lowercase: true,
      minlength: 3,
      maxlength: 40,
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      unique: true,
      sparse: true,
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
    profileImageData: { type: Buffer, select: false },
    profileImageContentType: { type: String, select: false },
    age: { type: Number, min: 1, max: 120, default: null },
    phone: { type: String, trim: true, maxlength: 20, default: "" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("User", userSchema);
