const express = require("express");
const Gallery = require("../../models/Gallery");
const GalleryFolder = require("../../models/GalleryFolder");

const router = express.Router();

router.get("/user/gallery", async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "User access only" });
    }
    const folders = await GalleryFolder.find({ deletedAt: null }).select(
      "name description isPublished",
    );
    const publishedFolderNames = folders
      .filter((folder) => folder.isPublished)
      .map((folder) => folder.name);
    const folderDescriptions = new Map(
      folders.map((folder) => [folder.name, folder.description]),
    );
    const gallery = await Gallery.find({
      deletedAt: null,
      $or: [
        { isPublished: true },
        { category: { $in: publishedFolderNames } },
      ],
    }).sort({ createdAt: -1 });
    res.json(
      gallery.map((image) => ({
        ...image.toObject(),
        folderDescription: folderDescriptions.get(image.category) || "",
      })),
    );
  } catch (err) {
    res.status(500).json({ message: "Failed to load published gallery", error: err.message });
  }
});

module.exports = router;
