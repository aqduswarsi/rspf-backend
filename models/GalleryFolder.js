const mongoose = require("mongoose");

const galleryFolderSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, default: "" },
    isPublished: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null, expires: 60 * 60 * 24 * 30 },
  },
  { timestamps: true },
);

module.exports = mongoose.model("GalleryFolder", galleryFolderSchema);
