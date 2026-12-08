const mongoose = require("mongoose");

const gallerySchema = new mongoose.Schema(
  {
    title: { type: String, default: "" },
    image: { type: String, required: true }, // base64 ya URL
    category: { type: String, default: "General" }, // General/Events/Training/Ceremony
    description: { type: String, default: "" },
    isPublished: { type: Boolean, default: false },
    deletedAt: { type: Date, default: null, expires: 60 * 60 * 24 * 30 },
    deletedByFolder: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GalleryFolder",
      default: null,
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Gallery", gallerySchema);
