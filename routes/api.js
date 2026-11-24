const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");

const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const authMiddleware = require("../middleware/authMiddleware");

const Event = require("../models/Event");
const News = require("../models/News");
const Gallery = require("../models/Gallery");
const GalleryFolder = require("../models/GalleryFolder");
const Course = require("../models/Course");
const Subject = require("../models/Subject");
const Lesson = require("../models/Lesson");
const Question = require("../models/Question");
const ExamResult = require("../models/ExamResult");
const SupportTicket = require("../models/SupportTicket");
const ContactDetails = require("../models/ContactDetails");
const ReattemptRequest = require("../models/ReattemptRequest");
const CourseProforma = require("../models/CourseProforma");
const Certificate = require("../models/Certificate");
const TrainingCertificate = require("../models/TrainingCertificate");
const Feedback = require("../models/Feedback");
const GuestLecture = require("../models/GuestLecture");
const FacultyMember = require("../models/FacultyMember"); // 👈 यह नई लाइन जोड़ें

const router = express.Router();

// =========================================================
//                    ADMIN ROUTES
// =========================================================

// ---------- REGISTER ----------
router.post("/admin/register", async (req, res) => {
  try {
    const { name, email, password, phone, designation } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({ message: "All fields required" });
    }

    const existing = await Admin.findOne({ email });
    if (existing) {
      return res.status(400).json({ message: "Email already registered" });
    }

    const hashed = await bcrypt.hash(password, 10);

    const admin = await Admin.create({
      name,
      email,
      password: hashed,
      phone: phone || "",
      designation: designation || "",
      role: "admin",
      isActive: true,
    });

    res.status(201).json({
      message: "Admin registered successfully ✅",
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- LOGIN ----------
router.post("/admin/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: "Email and password required" });
    }

    const admin = await Admin.findOne({ email });
    if (!admin) return res.status(400).json({ message: "Invalid credentials" });

    if (admin.isActive === false) {
      return res.status(403).json({ message: "Account disabled" });
    }

    const match = await bcrypt.compare(password, admin.password);
    if (!match) return res.status(400).json({ message: "Invalid credentials" });

    admin.lastLogin = new Date();
    admin.lastLoginIP = req.ip || "";
    await admin.save();

    const token = jwt.sign(
      { userId: admin._id, email: admin.email, role: admin.role },
      process.env.JWT_SECRET,
      { expiresIn: "7d" },
    );

    res.json({
      message: "Admin login successful ✅",
      token,
      admin: {
        id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        phone: admin.phone || "",
        designation: admin.designation || "",
        profilePic: admin.profilePic || "",
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- GET PROFILE ----------
router.get("/admin/profile", authMiddleware, async (req, res) => {
  try {
    const admin = await Admin.findById(req.user.userId).select("-password");
    if (!admin) return res.status(404).json({ message: "Admin not found" });
    res.json(admin);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- UPDATE PROFILE ----------
router.put("/admin/profile", authMiddleware, async (req, res) => {
  try {
    const { name, phone, designation, profilePic } = req.body;
    const admin = await Admin.findByIdAndUpdate(
      req.user.userId,
      { name, phone, designation, profilePic },
      { new: true },
    ).select("-password");
    res.json({ message: "Profile updated ✅", admin });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- CHANGE PASSWORD ----------
router.put("/admin/change-password", authMiddleware, async (req, res) => {
  try {
    const { newPassword, confirmPassword } = req.body;

    if (!newPassword || !confirmPassword) {
      return res
        .status(400)
        .json({ message: "New password and confirm password required" });
    }

    if (newPassword !== confirmPassword) {
      return res.status(400).json({ message: "Passwords do not match" });
    }

    if (newPassword.length < 6) {
      return res
        .status(400)
        .json({ message: "Password must be at least 6 characters" });
    }

    const admin = await Admin.findById(req.user.userId);
    if (!admin) return res.status(404).json({ message: "Admin not found" });

    admin.password = await bcrypt.hash(newPassword, 10);
    await admin.save();

    res.json({ message: "Password changed ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- LIST ALL ADMINS ----------
router.get("/admin/all", authMiddleware, async (req, res) => {
  try {
    const admins = await Admin.find()
      .select("-password")
      .sort({ createdAt: -1 });
    res.json(admins);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- DELETE ADMIN ----------
router.delete("/admin/:id", authMiddleware, async (req, res) => {
  try {
    await Admin.findByIdAndDelete(req.params.id);
    res.json({ message: "Admin deleted" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  BIO DATA ROUTES
// =========================================================

// ---------- CREATE BIO DATA (Admin only — verified) ----------
router.post("/users", authMiddleware, async (req, res) => {
  try {
    const bioData = await BioData.create({
      ...req.body,
      status: "verified",          // ← Set to verified directly when created by an admin
      verifiedBy: req.user.email || "admin",
      verifiedAt: new Date(),
    });
    res.status(201).json({
      message: "BIO Data added successfully ✅",
      data: bioData,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- LIST ALL ----------
router.get("/users", authMiddleware, async (req, res) => {
  try {
    const data = await BioData.find().sort({ createdAt: -1 });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- UNVERIFIED ----------
router.get("/users/unverified", authMiddleware, async (req, res) => {
  try {
    const data = await BioData.find({ status: "unverified" }).sort({
      createdAt: -1,
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- VERIFIED ----------
router.get("/users/verified", authMiddleware, async (req, res) => {
  try {
    const data = await BioData.find({ status: "verified" }).sort({
      createdAt: -1,
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- GET ONE ----------
router.get("/users/:id", authMiddleware, async (req, res) => {
  try {
    const data = await BioData.findById(req.params.id);
    if (!data) return res.status(404).json({ message: "Not found" });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- UPDATE ----------
router.put("/users/:id", authMiddleware, async (req, res) => {
  try {
    const data = await BioData.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
    });
    if (!data) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Updated ✅", data });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- ACCEPT ----------
router.patch("/users/:id/accept", authMiddleware, async (req, res) => {
  try {
    const data = await BioData.findByIdAndUpdate(
      req.params.id,
      {
        status: "verified",
        verifiedBy: req.user.email,
        verifiedAt: new Date(),
      },
      { new: true },
    );
    if (!data) return res.status(404).json({ message: "Not found" });
    res.json({ message: "User accepted ✅", data });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- BLOCK ----------
router.patch("/users/:id/block", authMiddleware, async (req, res) => {
  try {
    const data = await BioData.findByIdAndUpdate(
      req.params.id,
      { status: "blocked" },
      { new: true },
    );
    if (!data) return res.status(404).json({ message: "Not found" });
    res.json({ message: "User blocked", data });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- DELETE ----------
router.delete("/users/:id", authMiddleware, async (req, res) => {
  try {
    await BioData.findByIdAndDelete(req.params.id);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- STATS ----------
router.get("/stats", authMiddleware, async (req, res) => {
  try {
    const total = await BioData.countDocuments();
    const unverified = await BioData.countDocuments({ status: "unverified" });
    const verified = await BioData.countDocuments({ status: "verified" });
    const blocked = await BioData.countDocuments({ status: "blocked" });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayRegistered = await BioData.countDocuments({
      createdAt: { $gte: today },
    });

    res.json({ total, unverified, verified, blocked, todayRegistered });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  USER LOGIN (Phone + Custom Password / DOB)
// =========================================================

router.post("/user/login", async (req, res) => {
  try {
    const { phone, password } = req.body;

    if (!phone || !password) {
      return res.status(400).json({ message: "Phone and password required" });
    }

    const user = await BioData.findOne({ mobileNumber: phone });
    if (!user) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    if (user.status === "blocked") {
      return res
        .status(403)
        .json({ message: "Account blocked. Contact admin." });
    }

    if (user.status !== "verified") {
      return res.status(403).json({ message: "Account not verified yet." });
    }

    // ✅ Password check: custom password or date of birth (fallback)
    let passwordOk = false;

    if (user.password && user.password.length > 0) {
      // Check whether a custom password is set
      passwordOk = await bcrypt.compare(password, user.password);
    } else {
      // Fallback: DOB (ddmmyyyy)
      const dob = user.dateOfBirth || "";
      const parts = dob.split("-");
      const expected =
        parts.length === 3 ? `${parts[2]}${parts[1]}${parts[0]}` : "";
      passwordOk = expected && password === expected;
    }

    if (!passwordOk) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    const token = jwt.sign(
      {
        userId: user._id,
        phone: user.mobileNumber,
        name: user.nameEnglish,
        role: "user",
      },
      process.env.JWT_SECRET,
      { expiresIn: "30d" },
    );

    res.json({
      message: "Login successful ✅",
      token,
      user: {
        id: user._id,
        name: user.nameEnglish,
        phone: user.mobileNumber,
        email: user.email,
        rank: user.rank,
        zone: user.zone,
        status: user.status,
        photo: user.photo,
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  USER PROFILE (own data)
// =========================================================

router.get("/user/profile", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const user = await BioData.findById(req.user.userId);
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json(user);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/user/profile", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can update this" });
    }

    const allowed = [
      // Photo
      "photo",
      // Name & Parents
      "nameEnglish",
      "nameHindi",
      "fatherNameEnglish",
      "fatherNameHindi",
      "motherNameEnglish",
      "motherNameHindi",
      // Contact
      // "mobileNumber",
      "alternateMobile",
      "mobileWhatsapp",
      "alternateWhatsapp",
      "email",
      // Address
      "presentAddress",
      "presentPinCode",
      "permanentAddress",
      "permanentPinCode",
      "state",
      // Other
      "bloodGroup",
      "religion",
      "category",
      "caste",
    ];

    const updates = {};
    allowed.forEach((key) => {
      if (req.body[key] !== undefined) updates[key] = req.body[key];
    });

    // Ensure the name is not blank
    if (updates.nameEnglish !== undefined && !updates.nameEnglish.trim()) {
      return res.status(400).json({ message: "Name cannot be empty" });
    }

    // Pin code 6 digit check
    for (const field of ["presentPinCode", "permanentPinCode"]) {
      if (updates[field] && !/^\d{6}$/.test(updates[field])) {
        return res
          .status(400)
          .json({ message: `${field} must be 6 digits` });
      }
    }

    const user = await BioData.findByIdAndUpdate(req.user.userId, updates, {
      new: true,
    });

    res.json({ message: "Profile updated ✅", user });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  USER CHANGE PASSWORD
// =========================================================

router.put("/user/change-password", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Users only" });

    const { newPassword, confirmPassword } = req.body;

    if (!newPassword || !confirmPassword)
      return res.status(400).json({ message: "All fields required" });

    if (newPassword !== confirmPassword)
      return res.status(400).json({ message: "Passwords don't match" });

    if (newPassword.length < 6)
      return res.status(400).json({ message: "Min 6 characters" });

    const user = await BioData.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    user.password = await bcrypt.hash(newPassword, 10);
    await user.save();

    res.json({ message: "✅ Password updated successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  EVENT ROUTES
// =========================================================

// CREATE EVENT
router.post("/events", authMiddleware, async (req, res) => {
  try {
    const event = await Event.create(req.body);
    res.status(201).json({
      message: "Event added successfully ✅",
      data: event,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL EVENTS
router.get("/events", async (req, res) => {
  try {
    const events = await Event.find().sort({ createdAt: -1 });
    res.json(events);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE EVENT
router.put("/events/:id", authMiddleware, async (req, res) => {
  try {
    const event = await Event.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
    });
    if (!event) return res.status(404).json({ message: "Event not found" });
    res.json({ message: "Event updated ✅", data: event });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE EVENT
router.delete("/events/:id", authMiddleware, async (req, res) => {
  try {
    await Event.findByIdAndDelete(req.params.id);
    res.json({ message: "Event deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  NEWS ROUTES
// =========================================================

// CREATE NEWS
router.post("/news", authMiddleware, async (req, res) => {
  try {
    const news = await News.create(req.body);
    res.status(201).json({
      message: "News added successfully ✅",
      data: news,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL NEWS
router.get("/news", async (req, res) => {
  try {
    const newsList = await News.find().sort({ createdAt: -1 });
    res.json(newsList);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE NEWS
router.put("/news/:id", authMiddleware, async (req, res) => {
  try {
    const news = await News.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
    });
    if (!news) return res.status(404).json({ message: "News not found" });
    res.json({ message: "News updated ✅", data: news });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE NEWS
router.delete("/news/:id", authMiddleware, async (req, res) => {
  try {
    await News.findByIdAndDelete(req.params.id);
    res.json({ message: "News deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  GALLERY ROUTES
// =========================================================

// LIST GALLERY FOLDERS (create records for existing image categories once)
router.get("/gallery/folders", authMiddleware, authMiddleware.adminOnly, async (req, res) => {
  try {
    const categories = await Gallery.distinct("category");
    const folderNames = [...new Set(["General", ...categories.filter(Boolean)])];
    await GalleryFolder.bulkWrite(
      folderNames.map((name) => ({
        updateOne: {
          filter: { name },
          update: { $setOnInsert: { name } },
          upsert: true,
        },
      })),
    );
    const folders = await GalleryFolder.find().sort({ name: 1 });
    res.json(folders);
  } catch (err) {
    res.status(500).json({ message: "Failed to load gallery folders", error: err.message });
  }
});

// CREATE GALLERY FOLDER
router.post("/gallery/folders", authMiddleware, authMiddleware.adminOnly, async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    if (!name) return res.status(400).json({ message: "Folder name is required" });
    const existing = await GalleryFolder.findOne({
      name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    });
    if (existing) return res.status(409).json({ message: "A folder with this name already exists" });
    const folder = await GalleryFolder.create({
      name,
      description: String(req.body.description || "").trim(),
      isPublished: false,
    });
    res.status(201).json({ message: "Folder created", data: folder });
  } catch (err) {
    res.status(500).json({ message: "Failed to create folder", error: err.message });
  }
});

// RENAME, DESCRIBE OR PUBLISH GALLERY FOLDER
router.put("/gallery/folders/:id", authMiddleware, authMiddleware.adminOnly, async (req, res) => {
  try {
    const folder = await GalleryFolder.findById(req.params.id);
    if (!folder) return res.status(404).json({ message: "Folder not found" });

    const previousName = folder.name;
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) return res.status(400).json({ message: "Folder name is required" });
      const duplicate = await GalleryFolder.findOne({
        _id: { $ne: folder._id },
        name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      });
      if (duplicate) return res.status(409).json({ message: "A folder with this name already exists" });
      folder.name = name;
    }
    if (req.body.description !== undefined) {
      folder.description = String(req.body.description).trim();
    }
    if (req.body.isPublished !== undefined) {
      folder.isPublished = Boolean(req.body.isPublished);
    }

    if (folder.name !== previousName) {
      await Gallery.updateMany({ category: previousName }, { $set: { category: folder.name } });
    }
    await folder.save();
    res.json({ message: "Folder updated", data: folder });
  } catch (err) {
    res.status(500).json({ message: "Failed to update folder", error: err.message });
  }
});

// DELETE GALLERY FOLDER AND ITS IMAGES
router.delete("/gallery/folders/:id", authMiddleware, authMiddleware.adminOnly, async (req, res) => {
  try {
    const folder = await GalleryFolder.findById(req.params.id);
    if (!folder) return res.status(404).json({ message: "Folder not found" });
    const result = await Gallery.deleteMany({ category: folder.name });
    await folder.deleteOne();
    res.json({ message: "Folder and its images deleted", deletedImages: result.deletedCount });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete folder", error: err.message });
  }
});

// CREATE GALLERY IMAGE
router.post("/gallery", authMiddleware, authMiddleware.adminOnly, async (req, res) => {
  try {
    const category = String(req.body.category || "General").trim();
    const folder = await GalleryFolder.findOne({ name: category });
    if (!folder) return res.status(400).json({ message: "Select a valid gallery folder" });
    const gallery = await Gallery.create({
      image: req.body.image,
      title: req.body.title || "",
      description: req.body.description || "",
      category: folder.name,
      isPublished: Boolean(req.body.isPublished),
    });
    res.status(201).json({
      message: "Image added to gallery ✅",
      data: gallery,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL GALLERY FOR ADMIN
router.get("/gallery", authMiddleware, authMiddleware.adminOnly, async (req, res) => {
  try {
    const gallery = await Gallery.find().sort({ createdAt: -1 });
    res.json(gallery);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ONLY PUBLISHED GALLERY CONTENT FOR SIGNED-IN USERS
router.get("/user/gallery", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "User access only" });
    }
    const folders = await GalleryFolder.find().select("name description isPublished");
    const publishedFolderNames = folders
      .filter((folder) => folder.isPublished)
      .map((folder) => folder.name);
    const folderDescriptions = new Map(
      folders.map((folder) => [folder.name, folder.description]),
    );
    const gallery = await Gallery.find({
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

// UPDATE GALLERY
router.put("/gallery/:id", authMiddleware, authMiddleware.adminOnly, async (req, res) => {
  try {
    const updates = {};
    for (const field of ["title", "description", "isPublished"]) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    if (req.body.category !== undefined) {
      const category = String(req.body.category).trim();
      const folder = await GalleryFolder.findOne({ name: category });
      if (!folder) return res.status(400).json({ message: "Select a valid gallery folder" });
      updates.category = folder.name;
    }
    const gallery = await Gallery.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true,
    });
    if (!gallery) return res.status(404).json({ message: "Image not found" });
    res.json({ message: "Image updated ✅", data: gallery });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE GALLERY IMAGE
router.delete("/gallery/:id", authMiddleware, authMiddleware.adminOnly, async (req, res) => {
  try {
    await Gallery.findByIdAndDelete(req.params.id);
    res.json({ message: "Image deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//              PUBLIC REGISTRATION (No Auth Required)
// =========================================================

router.post("/public/register", async (req, res) => {
  try {
    const { nameEnglish, mobileNumber, declarationAccepted } = req.body;

    // Basic validation
    if (!nameEnglish || !mobileNumber) {
      return res.status(400).json({
        message: "Name and Mobile Number are required",
      });
    }

    if (!declarationAccepted) {
      return res.status(400).json({
        message: "Please accept the Declaration",
      });
    }

    // Check duplicate mobile
    const existing = await BioData.findOne({ mobileNumber });
    if (existing) {
      return res.status(400).json({
        message: "This mobile number is already registered",
      });
    }

    // Create with status unverified
    const bioData = await BioData.create({
      ...req.body,
      status: "unverified",
    });

    res.status(201).json({
      message: "Registration successful! Please wait for admin verification.",
      data: {
        id: bioData._id,
        nameEnglish: bioData.nameEnglish,
        mobileNumber: bioData.mobileNumber,
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  COURSE ROUTES
// =========================================================

// CREATE COURSE (Admin only)
router.post("/education/courses", authMiddleware, async (req, res) => {
  try {
    const { name } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ message: "Course name is required" });
    }

    // Duplicate check (case-insensitive)
    const existing = await Course.findOne({
      name: { $regex: `^${name.trim()}$`, $options: "i" },
    });
    if (existing) {
      return res.status(400).json({ message: "Course already exists" });
    }

    const course = await Course.create({ name: name.trim() });
    res.status(201).json({
      message: "Course added successfully ✅",
      data: course,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL COURSES (Public)
router.get("/education/courses", async (req, res) => {
  try {
    const courses = await Course.find().sort({ createdAt: -1 });
    res.json(courses);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE COURSE (Admin only)
router.put("/education/courses/:id", authMiddleware, async (req, res) => {
  try {
    const { name } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ message: "Course name is required" });
    }

    const course = await Course.findByIdAndUpdate(
      req.params.id,
      { name: name.trim() },
      { new: true }
    );

    if (!course) return res.status(404).json({ message: "Course not found" });

    res.json({ message: "Course updated ✅", data: course });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE COURSE (Admin only)
router.delete("/education/courses/:id", authMiddleware, async (req, res) => {
  try {
    const course = await Course.findByIdAndDelete(req.params.id);
    if (!course) return res.status(404).json({ message: "Course not found" });
    res.json({ message: "Course deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  SUBJECT ROUTES
// =========================================================

// CREATE SUBJECT (Admin only)
router.post("/education/subjects", authMiddleware, async (req, res) => {
  try {
    const { name, courseId } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ message: "Subject name is required" });
    }

    if (!courseId) {
      return res.status(400).json({ message: "Course is required" });
    }

    // Verify course exists
    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }

    // Duplicate check within same course
    const existing = await Subject.findOne({
      courseId,
      name: { $regex: `^${name.trim()}$`, $options: "i" },
    });
    if (existing) {
      return res
        .status(400)
        .json({ message: "Subject already exists in this course" });
    }

    const subject = await Subject.create({
      name: name.trim(),
      courseId,
    });

    // Populate course name for response
    const populated = await Subject.findById(subject._id).populate(
      "courseId",
      "name"
    );

    res.status(201).json({
      message: "Subject added successfully ✅",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL SUBJECTS (Public) — supports ?courseId=xyz filter
router.get("/education/subjects", async (req, res) => {
  try {
    const { courseId } = req.query;

    const filter = {};
    if (courseId) filter.courseId = courseId;

    const subjects = await Subject.find(filter)
      .populate("courseId", "name")
      .sort({ createdAt: -1 });

    res.json(subjects);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE SUBJECT (Admin only)
router.put("/education/subjects/:id", authMiddleware, async (req, res) => {
  try {
    const { name, courseId } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ message: "Subject name is required" });
    }

    const updateData = { name: name.trim() };
    if (courseId) updateData.courseId = courseId;

    const subject = await Subject.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true }
    ).populate("courseId", "name");

    if (!subject) return res.status(404).json({ message: "Subject not found" });

    res.json({ message: "Subject updated ✅", data: subject });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE SUBJECT (Admin only)
router.delete("/education/subjects/:id", authMiddleware, async (req, res) => {
  try {
    const subject = await Subject.findByIdAndDelete(req.params.id);
    if (!subject) return res.status(404).json({ message: "Subject not found" });
    res.json({ message: "Subject deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  LESSON ROUTES
// =========================================================

// CREATE LESSON (Admin only)
router.post("/education/lessons", authMiddleware, async (req, res) => {
  try {
    const { title, content, pdfUrl, courseId, subjectId } = req.body;

    if (!courseId) {
      return res.status(400).json({ message: "Course is required" });
    }
    if (!subjectId) {
      return res.status(400).json({ message: "Subject is required" });
    }

    // At least one field required
    if (!title?.trim() && !content?.trim() && !pdfUrl?.trim()) {
      return res.status(400).json({
        message: "At least one of Title, Description, or PDF is required",
      });
    }

    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });

    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ message: "Subject not found" });

    if (subject.courseId.toString() !== courseId.toString()) {
      return res
        .status(400)
        .json({ message: "Subject does not belong to this course" });
    }

    const lesson = await Lesson.create({
      title: (title || "").trim(),
      content: content || "",
      pdfUrl: pdfUrl || "",
      courseId,
      subjectId,
    });

    const populated = await Lesson.findById(lesson._id)
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.status(201).json({
      message: "Lesson added successfully",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL LESSONS (Public) — supports ?courseId= & ?subjectId=
router.get("/education/lessons", async (req, res) => {
  try {
    const { courseId, subjectId } = req.query;

    const filter = {};
    if (courseId) filter.courseId = courseId;
    if (subjectId) filter.subjectId = subjectId;

    const lessons = await Lesson.find(filter)
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    res.json(lessons);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE LESSON (Admin only)
router.put("/education/lessons/:id", authMiddleware, async (req, res) => {
  try {
    const { title, content, pdfUrl, courseId, subjectId } = req.body;

    const updateData = {};
    if (title !== undefined) updateData.title = title.trim();
    if (content !== undefined) updateData.content = content;
    if (pdfUrl !== undefined) updateData.pdfUrl = pdfUrl;
    if (courseId !== undefined) updateData.courseId = courseId;
    if (subjectId !== undefined) updateData.subjectId = subjectId;

    const lesson = await Lesson.findByIdAndUpdate(req.params.id, updateData, {
      new: true,
    })
      .populate("courseId", "name")
      .populate("subjectId", "name");

    if (!lesson) return res.status(404).json({ message: "Lesson not found" });

    res.json({ message: "Lesson updated", data: lesson });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE LESSON (Admin only)
router.delete("/education/lessons/:id", authMiddleware, async (req, res) => {
  try {
    const lesson = await Lesson.findByIdAndDelete(req.params.id);
    if (!lesson) return res.status(404).json({ message: "Lesson not found" });
    res.json({ message: "Lesson deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  EXAM QUESTION ROUTES
// =========================================================

// CREATE QUESTION (Admin only)
router.post("/education/exam/questions", authMiddleware, async (req, res) => {
  try {
    const {
      question,
      questionHindi,
      type,
      options,
      optionsHindi,
      correctAnswer,
      courseId,
      subjectId,
    } = req.body;

    // Validation
    if (!question || !question.trim()) {
      return res.status(400).json({ message: "Question is required" });
    }

    const validTypes = ["MCQ", "Fill in the Blank", "True / False", "Written"];
    if (!type || !validTypes.includes(type)) {
      return res.status(400).json({ message: "Valid question type is required" });
    }

    if (!courseId) {
      return res.status(400).json({ message: "Course is required" });
    }

    if (!subjectId) {
      return res.status(400).json({ message: "Subject is required" });
    }

    // Verify course exists
    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }

    // Verify subject exists and belongs to course
    const subject = await Subject.findById(subjectId);
    if (!subject) {
      return res.status(404).json({ message: "Subject not found" });
    }

    if (subject.courseId.toString() !== courseId.toString()) {
      return res
        .status(400)
        .json({ message: "Subject does not belong to this course" });
    }

    // Type-specific validation
    let finalOptions = [];
    let finalAnswer = "";

    if (type === "MCQ") {
      if (!Array.isArray(options) || options.length < 2) {
        return res
          .status(400)
          .json({ message: "MCQ requires at least 2 options" });
      }
      if (!correctAnswer || !correctAnswer.trim()) {
        return res
          .status(400)
          .json({ message: "Correct answer is required for MCQ" });
      }
      finalOptions = options;
      finalAnswer = correctAnswer.trim();
    } else if (type === "Fill in the Blank") {
      if (!correctAnswer || !correctAnswer.trim()) {
        return res
          .status(400)
          .json({ message: "Correct answer is required" });
      }
      finalAnswer = correctAnswer.trim();
    } else if (type === "True / False") {
      if (!["True", "False"].includes(correctAnswer)) {
        return res
          .status(400)
          .json({ message: "Correct answer must be 'True' or 'False'" });
      }
      finalAnswer = correctAnswer;
    } else if (type === "Written") {
      finalAnswer = ""; // No correct answer for Written
    }

    const newQuestion = await Question.create({
      question: question.trim(),
      questionHindi: (questionHindi || "").trim(),
      type,
      options: finalOptions,
      optionsHindi: Array.isArray(optionsHindi) ? optionsHindi : [],
      correctAnswer: finalAnswer,
      courseId,
      subjectId,
    });

    const populated = await Question.findById(newQuestion._id)
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.status(201).json({
      message: "Question added successfully ✅",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL QUESTIONS (Public) — supports filters
router.get("/education/exam/questions", async (req, res) => {
  try {
    const { courseId, subjectId, type } = req.query;

    const filter = {};
    if (courseId) filter.courseId = courseId;
    if (subjectId) filter.subjectId = subjectId;
    if (type) filter.type = type;

    const questions = await Question.find(filter)
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    res.json(questions);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// GET SINGLE QUESTION (Public)
router.get("/education/exam/questions/:id", async (req, res) => {
  try {
    const question = await Question.findById(req.params.id)
      .populate("courseId", "name")
      .populate("subjectId", "name");

    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }

    res.json(question);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE QUESTION (Admin only)
router.put("/education/exam/questions/:id", authMiddleware, async (req, res) => {
  try {
    const {
      question,
      questionHindi,
      type,
      options,
      optionsHindi,
      correctAnswer,
      courseId,
      subjectId,
    } = req.body;

   const updateData = {};
   if (question !== undefined) updateData.question = question.trim();
   if (questionHindi !== undefined)
     updateData.questionHindi = questionHindi.trim();
   if (type !== undefined) updateData.type = type;
   if (options !== undefined) updateData.options = options;
   if (optionsHindi !== undefined) updateData.optionsHindi = optionsHindi;
   if (correctAnswer !== undefined) updateData.correctAnswer = correctAnswer;
   if (courseId !== undefined) updateData.courseId = courseId;
   if (subjectId !== undefined) updateData.subjectId = subjectId;

    const updated = await Question.findByIdAndUpdate(req.params.id, updateData, {
      new: true,
    })
      .populate("courseId", "name")
      .populate("subjectId", "name");

    if (!updated) {
      return res.status(404).json({ message: "Question not found" });
    }

    res.json({ message: "Question updated ✅", data: updated });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE QUESTION (Admin only)
router.delete(
  "/education/exam/questions/:id",
  authMiddleware,
  async (req, res) => {
    try {
      const question = await Question.findByIdAndDelete(req.params.id);
      if (!question) {
        return res.status(404).json({ message: "Question not found" });
      }
      res.json({ message: "Question deleted ✅" });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

// =========================================================
//              EXAM SUBMIT (User)
// =========================================================

router.post("/education/exam/submit", authMiddleware, async (req, res) => {
  try {
    const { userId, courseId, subjectId, answers } = req.body;

    if (!userId || !courseId || !subjectId) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    if (!Array.isArray(answers) || answers.length === 0) {
      return res.status(400).json({ message: "Answers are required" });
    }

    // Verify user
    const user = await BioData.findById(userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    // Verify course
    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });

    // Verify subject
    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ message: "Subject not found" });

    // Fetch all questions
    const questionIds = answers.map((a) => a.questionId);
    const questions = await Question.find({ _id: { $in: questionIds } });

    if (questions.length === 0) {
      return res.status(400).json({ message: "No valid questions found" });
    }

    let autoCorrect = 0;
    let autoWrong = 0;
    let writtenPending = 0;
    let maxScore = 0;

    const processedAnswers = [];

    for (const ans of answers) {
      const q = questions.find((qq) => qq._id.toString() === ans.questionId);
      if (!q) continue;

      const userAnswer = (ans.userAnswer || "").toString().trim();
      const correctAnswer = (q.correctAnswer || "").toString().trim();

      let isCorrect = false;
      let marks = 0;
      let reviewed = false;
      const maxMarks = 1;
      maxScore += maxMarks;

      if (q.type === "Written") {
        // Written — pending, admin will review
        writtenPending++;
        marks = 0;
        reviewed = false;
      } else {
        // Auto-check (case insensitive for Fill)
        if (q.type === "Fill in the Blank") {
          isCorrect =
            userAnswer.toLowerCase() === correctAnswer.toLowerCase() &&
            userAnswer !== "";
        } else {
          isCorrect = userAnswer === correctAnswer;
        }

        if (isCorrect) {
          marks = maxMarks;
          autoCorrect++;
        } else {
          autoWrong++;
        }
        reviewed = true;
      }

      processedAnswers.push({
        questionId: q._id,
        questionText: q.question,
        type: q.type,
        userAnswer,
        correctAnswer,
        isCorrect,
        marks,
        maxMarks,
        reviewed,
      });
    }

    const totalScore = processedAnswers.reduce(
      (sum, a) => sum + (a.marks || 0),
      0
    );

    const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

    // Status
    let status = "pending";
    if (writtenPending === 0) {
      status = percentage >= 50 ? "Pass" : "Fail";
    }

    const result = await ExamResult.create({
      userId,
      courseId,
      subjectId,
      answers: processedAnswers,
      totalQuestions: processedAnswers.length,
      autoCorrect,
      autoWrong,
      writtenPending,
      totalScore,
      maxScore,
      percentage,
      status,
    });

    const populated = await ExamResult.findById(result._id)
      .populate("userId", "nameEnglish rollNumber mobileNumber presentAddress category")
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.status(201).json({
      message: "Exam submitted successfully ✅",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//              EXAM RESULT ROUTES
// =========================================================

// LIST ALL RESULTS (Admin)
router.get("/education/exam/results", authMiddleware, async (req, res) => {
  try {
    const { userId, courseId, subjectId, status, isPrinted } = req.query;

    const filter = {};
    if (userId) filter.userId = userId;
    if (courseId) filter.courseId = courseId;
    if (subjectId) filter.subjectId = subjectId;
    if (status) filter.status = status;
    if (isPrinted !== undefined) filter.isPrinted = isPrinted === "true";

    const results = await ExamResult.find(filter)
      .populate("userId", "nameEnglish rollNumber mobileNumber presentAddress category")
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    res.json(results);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// GET SINGLE RESULT
router.get("/education/exam/results/:id", authMiddleware, async (req, res) => {
  try {
    const result = await ExamResult.findById(req.params.id)
      .populate("userId", "nameEnglish rollNumber mobileNumber presentAddress category")
      .populate("courseId", "name")
      .populate("subjectId", "name");

    if (!result) return res.status(404).json({ message: "Result not found" });
    res.json(result);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE RESULT (Admin — enter written marks, change status, and mark as printed)
router.put("/education/exam/results/:id", authMiddleware, async (req, res) => {
  try {
    const { answers, isPrinted } = req.body;

    const result = await ExamResult.findById(req.params.id);
    if (!result) return res.status(404).json({ message: "Result not found" });

    // Update Written answers marks
    if (Array.isArray(answers)) {
      for (const updated of answers) {
        const existing = result.answers.find(
          (a) => a.questionId.toString() === updated.questionId
        );
        if (existing && existing.type === "Written") {
          existing.marks = updated.marks || 0;
          existing.isCorrect = (updated.marks || 0) > 0;
          existing.reviewed = true;
        }
      }
    }

    // Recalculate
    const totalScore = result.answers.reduce((sum, a) => sum + (a.marks || 0), 0);
    const writtenPending = result.answers.filter(
      (a) => a.type === "Written" && !a.reviewed
    ).length;

    result.totalScore = totalScore;
    result.writtenPending = writtenPending;
    result.percentage =
      result.maxScore > 0
        ? Math.round((totalScore / result.maxScore) * 100)
        : 0;

    if (writtenPending === 0) {
      result.status = result.percentage >= 50 ? "Pass" : "Fail";
    }

    if (isPrinted !== undefined) result.isPrinted = isPrinted;

    result.reviewedBy = req.user.email || "admin";
    result.reviewedAt = new Date();

    await result.save();

    const populated = await ExamResult.findById(result._id)
      .populate("userId", "nameEnglish rollNumber mobileNumber presentAddress category")
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.json({ message: "Result updated ✅", data: populated });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE RESULT
router.delete("/education/exam/results/:id", authMiddleware, async (req, res) => {
  try {
    const result = await ExamResult.findByIdAndDelete(req.params.id);
    if (!result) return res.status(404).json({ message: "Result not found" });
    res.json({ message: "Result deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  SUPPORT TICKET ROUTES
// =========================================================

// CREATE TICKET (User)
router.post("/support/tickets", authMiddleware, async (req, res) => {
  try {
    const { userId, question } = req.body;

    if (!userId || !question || !question.trim()) {
      return res
        .status(400)
        .json({ message: "User and question are required" });
    }

    const ticket = await SupportTicket.create({
      userId,
      question: question.trim(),
    });

    res.status(201).json({
      message: "Ticket submitted successfully ✅",
      data: ticket,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST TICKETS (Admin) — ?status=pending|answered | ?userId=xyz
router.get("/support/tickets", authMiddleware, async (req, res) => {
  try {
    const { status, userId } = req.query;

    const filter = {};
    if (status) filter.status = status;
    if (userId) filter.userId = userId;

    const tickets = await SupportTicket.find(filter)
      .populate("userId", "nameEnglish rollNumber mobileNumber")
      .sort({ createdAt: -1 });

    res.json(tickets);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// REPLY TO TICKET (Admin)
router.put("/support/tickets/:id", authMiddleware, async (req, res) => {
  try {
    const { answer } = req.body;

    if (!answer || !answer.trim()) {
      return res.status(400).json({ message: "Answer is required" });
    }

    const ticket = await SupportTicket.findByIdAndUpdate(
      req.params.id,
      {
        answer: answer.trim(),
        status: "answered",
        repliedBy: req.user.email || "admin",
        repliedAt: new Date(),
      },
      { new: true }
    ).populate("userId", "nameEnglish rollNumber mobileNumber");

    if (!ticket) return res.status(404).json({ message: "Ticket not found" });

    res.json({ message: "Ticket replied ✅", data: ticket });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE TICKET (Admin)
router.delete("/support/tickets/:id", authMiddleware, async (req, res) => {
  try {
    const ticket = await SupportTicket.findByIdAndDelete(req.params.id);
    if (!ticket) return res.status(404).json({ message: "Ticket not found" });
    res.json({ message: "Ticket deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  CONTACT DETAILS
// =========================================================

// GET (Public)
router.get("/contact/details", async (req, res) => {
  try {
    let contact = await ContactDetails.findOne();
    if (!contact) {
      contact = { phone: "", email: "", address: "", whatsapp: "" };
    }
    res.json(contact);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE (Admin) — upsert (single record)
router.put("/contact/details", authMiddleware, async (req, res) => {
  try {
    const { phone, email, address, whatsapp } = req.body;

    let contact = await ContactDetails.findOne();

    if (contact) {
      contact.phone = phone ?? contact.phone;
      contact.email = email ?? contact.email;
      contact.address = address ?? contact.address;
      contact.whatsapp = whatsapp ?? contact.whatsapp;
      await contact.save();
    } else {
      contact = await ContactDetails.create({
        phone,
        email,
        address,
        whatsapp,
      });
    }

    res.json({ message: "Contact details saved ✅", data: contact });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  EXAM ROUTES (NEW)
// =========================================================

const Exam = require("../models/Exam");

// ---------- ADMIN: CREATE EXAM ----------
router.post("/education/exams", authMiddleware, async (req, res) => {
  try {
    const {
      title, description, courseId, subjectId,
      duration, passPercentage, questionIds,
      startTime, endTime, // 👈 NEW
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ message: "Exam title is required" });
    }
    if (!courseId) {
      return res.status(400).json({ message: "Course is required" });
    }
    if (!subjectId) {
      return res.status(400).json({ message: "Subject is required" });
    }

    // 👇 NEW: Time validation
    if (!startTime || !endTime) {
      return res.status(400).json({ message: "Start time and End time are required" });
    }
    if (new Date(startTime) >= new Date(endTime)) {
      return res.status(400).json({ message: "End time must be after Start time" });
    }

    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });

    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ message: "Subject not found" });

    if (subject.courseId.toString() !== courseId.toString()) {
      return res.status(400).json({ message: "Subject does not belong to this course" });
    }

    const exam = await Exam.create({
      title: title.trim(),
      description: description || "",
      courseId,
      subjectId,
      duration: duration || 30,
      passPercentage: passPercentage || 50,
      questionIds: Array.isArray(questionIds) ? questionIds : [],
      startTime: new Date(startTime), // 👈 NEW
      endTime: new Date(endTime),     // 👈 NEW
      createdBy: req.user.email || "admin",
    });

    const populated = await Exam.findById(exam._id)
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.status(201).json({
      message: "Exam created successfully ✅",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- ADMIN: LIST EXAMS ----------
router.get("/education/exams", authMiddleware, async (req, res) => {
  try {
    const { courseId, subjectId } = req.query;
    const filter = {};
    if (courseId) filter.courseId = courseId;
    if (subjectId) filter.subjectId = subjectId;

    const exams = await Exam.find(filter)
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    // Include the question count with each exam
    const withCount = exams.map((e) => ({
      ...e.toObject(),
      questionCount: e.questionIds?.length || 0,
    }));

    res.json(withCount);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- ADMIN: GET SINGLE EXAM (with full questions) ----------
router.get("/education/exams/:id", authMiddleware, async (req, res) => {
  try {
    const exam = await Exam.findById(req.params.id)
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .populate("questionIds");

    if (!exam) return res.status(404).json({ message: "Exam not found" });
    res.json(exam);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- ADMIN: UPDATE EXAM ----------
router.put("/education/exams/:id", authMiddleware, async (req, res) => {
  try {
    const {
      title, description, duration, passPercentage, isActive,
      startTime, endTime, // 👈 NEW
    } = req.body;

    const updateData = {};
    if (title !== undefined) updateData.title = title.trim();
    if (description !== undefined) updateData.description = description;
    if (duration !== undefined) updateData.duration = duration;
    if (passPercentage !== undefined) updateData.passPercentage = passPercentage;
    if (isActive !== undefined) updateData.isActive = isActive;
    if (startTime !== undefined) updateData.startTime = new Date(startTime); // 👈 NEW
    if (endTime !== undefined) updateData.endTime = new Date(endTime);       // 👈 NEW

    // 👇 NEW: Validate when both values are provided
    if (startTime && endTime && new Date(startTime) >= new Date(endTime)) {
      return res.status(400).json({ message: "End time must be after Start time" });
    }

    const exam = await Exam.findByIdAndUpdate(req.params.id, updateData, { new: true })
      .populate("courseId", "name")
      .populate("subjectId", "name");

    if (!exam) return res.status(404).json({ message: "Exam not found" });
    res.json({ message: "Exam updated ✅", data: exam });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
}); 

// ---------- ADMIN: DELETE EXAM ----------
router.delete("/education/exams/:id", authMiddleware, async (req, res) => {
  try {
    const exam = await Exam.findByIdAndDelete(req.params.id);
    if (!exam) return res.status(404).json({ message: "Exam not found" });
    res.json({ message: "Exam deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- ADMIN: ATTACH QUESTIONS TO EXAM ----------
router.post("/education/exams/:id/questions", authMiddleware, async (req, res) => {
  try {
    const { questionIds } = req.body;

    if (!Array.isArray(questionIds) || questionIds.length === 0) {
      return res.status(400).json({ message: "questionIds array required" });
    }

    // Find the exam
    const exam = await Exam.findById(req.params.id);
    if (!exam) return res.status(404).json({ message: "Exam not found" });

    // Check whether all questions exist
    const found = await Question.find({ _id: { $in: questionIds } });
    if (found.length !== questionIds.length) {
      return res.status(400).json({ message: "Some questions not found" });
    }

    // ⚠️ IMPORTANT: Every question must belong to the same subject as the exam
    const examSubjectId = exam.subjectId?.toString();
    const wrongSubject = found.find((q) => {
      // Allow questions with a null subject for legacy data
      if (!q.subjectId) return false;
      return q.subjectId.toString() !== examSubjectId;
    });

    if (wrongSubject) {
      return res.status(400).json({
        message:
          "❌ Only questions from the same subject can be attached to this exam.",
      });
    }

    // Attach the questions
    const updated = await Exam.findByIdAndUpdate(
      req.params.id,
      { questionIds },
      { new: true }
    )
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .populate("questionIds");

    res.json({
      message: `✅ ${questionIds.length} questions attached`,
      data: updated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//              USER: AVAILABLE EXAMS
// =========================================================

router.get("/user/exams/:id", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const exam = await Exam.findById(req.params.id)
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .populate("questionIds");

    if (!exam) return res.status(404).json({ message: "Exam not found" });
    if (!exam.isActive) return res.status(400).json({ message: "Exam is not active" });

    const existingResult = await ExamResult.findOne({
      userId: req.user.userId,
      examId: exam._id,
    });

    // Approved + not yet used reattempt
    const approvedReattempt = await ReattemptRequest.findOne({
      userId: req.user.userId,
      examId: exam._id,
      status: "approved",
      used: { $ne: true },
    });

    // Time window check - skipped when the user has an approved reattempt
    if (!approvedReattempt) {
      const now = new Date();
      if (exam.startTime && now < new Date(exam.startTime)) {
        return res.status(403).json({
          message: "The exam has not started yet. Please wait until it starts.",
          statusMessage: "not_started",
          startTime: exam.startTime,
        });
      }
      if (exam.endTime && now > new Date(exam.endTime)) {
        return res.status(403).json({
          message: "The exam has ended.",
          statusMessage: "ended",
        });
      }
    }

    // Already attempted and no usable reattempt
    if (existingResult && !approvedReattempt) {
      const usedReattempt = await ReattemptRequest.findOne({
        userId: req.user.userId,
        examId: exam._id,
        status: "approved",
        used: true,
      });

      if (usedReattempt) {
        return res.status(403).json({
          message: "Your one reattempt for this exam has been used.",
          reattemptUsed: true,
        });
      }

      return res.status(403).json({
        message:
          "You have already attempted this exam. Submit a request to retake it.",
        alreadyAttempted: true,
      });
    }

    // Do not send correctAnswer to the user
    const safeQuestions = (exam.questionIds || []).map((q) => ({
      _id: q._id,
      question: q.question,
      questionHindi: q.questionHindi || "",
      type: q.type,
      options: q.options,
      optionsHindi: q.optionsHindi || [],
    }));

    res.json({
      _id: exam._id,
      title: exam.title,
      description: exam.description,
      duration: exam.duration,
      passPercentage: exam.passPercentage,
      startTime: exam.startTime,
      endTime: exam.endTime,
      courseName: exam.courseId?.name || "",
      subjectName: exam.subjectId?.name || "",
      isReattempt: !!approvedReattempt,
      questions: safeQuestions,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});


// -------------------------------------------------------------------------
// 2) REPLACE:  router.post("/user/exams/:id/submit", ...)      (USER: SUBMIT EXAM)
//    - The approved request is NOT deleted any more, it is marked used = true
//    - The old result is replaced only after the new one is ready
// -------------------------------------------------------------------------
router.post("/user/exams/:id/submit", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const { answers } = req.body;
    if (!Array.isArray(answers) || answers.length === 0) {
      return res.status(400).json({ message: "Answers are required" });
    }

    const exam = await Exam.findById(req.params.id).populate("questionIds");
    if (!exam) return res.status(404).json({ message: "Exam not found" });

    const existingResult = await ExamResult.findOne({
      userId: req.user.userId,
      examId: exam._id,
    });

    const approvedReattempt = await ReattemptRequest.findOne({
      userId: req.user.userId,
      examId: exam._id,
      status: "approved",
      used: { $ne: true },
    });

    // Already submitted and no usable reattempt -> block
    if (existingResult && !approvedReattempt) {
      const usedReattempt = await ReattemptRequest.findOne({
        userId: req.user.userId,
        examId: exam._id,
        status: "approved",
        used: true,
      });

      return res.status(403).json({
        message: usedReattempt
          ? "Your one reattempt for this exam has been used."
          : "You have already submitted this exam.",
      });
    }

    const questions = exam.questionIds || [];

    if (questions.length === 0) {
      return res.status(400).json({ message: "This exam has no questions" });
    }

    let autoCorrect = 0, autoWrong = 0, writtenPending = 0, maxScore = 0;
    const processedAnswers = [];

    for (const q of questions) {
      const ans = answers.find((a) => a.questionId === q._id.toString());
      const userAnswer = (ans?.userAnswer || "").toString().trim();
      const correctAnswer = (q.correctAnswer || "").toString().trim();

      let isCorrect = false, marks = 0, reviewed = false;
      const maxMarks = 1;
      maxScore += maxMarks;

      if (q.type === "Written") {
        writtenPending++;
        marks = 0;
        reviewed = false;
      } else {
        if (q.type === "Fill in the Blank") {
          isCorrect = userAnswer.toLowerCase() === correctAnswer.toLowerCase() && userAnswer !== "";
        } else {
          isCorrect = userAnswer === correctAnswer;
        }
        marks = isCorrect ? maxMarks : 0;
        if (isCorrect) autoCorrect++; else autoWrong++;
        reviewed = true;
      }

      processedAnswers.push({
        questionId: q._id,
        questionText: q.question,
        type: q.type,
        userAnswer,
        correctAnswer,
        isCorrect,
        marks,
        maxMarks,
        reviewed,
      });
    }

    const totalScore = processedAnswers.reduce((s, a) => s + (a.marks || 0), 0);
    const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;

    let status = "pending";
    if (writtenPending === 0) {
      status = percentage >= (exam.passPercentage || 50) ? "Pass" : "Fail";
    }

    // Reattempt: replace the previous result with the new one
    if (existingResult && approvedReattempt) {
      await ExamResult.findByIdAndDelete(existingResult._id);
    }

    const result = await ExamResult.create({
      userId: req.user.userId,
      examId: exam._id,
      courseId: exam.courseId,
      subjectId: exam.subjectId,
      answers: processedAnswers,
      totalQuestions: processedAnswers.length,
      autoCorrect,
      autoWrong,
      writtenPending,
      totalScore,
      maxScore,
      percentage,
      status,
    });

    // Mark the reattempt as used (kept in DB so a 2nd reattempt is blocked)
    if (approvedReattempt) {
      approvedReattempt.used = true;
      approvedReattempt.usedAt = new Date();
      approvedReattempt.resultId = result._id;
      await approvedReattempt.save();
    }

    const populated = await ExamResult.findById(result._id)
      .populate("userId", "nameEnglish rollNumber mobileNumber")
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .populate("examId", "title");

    res.status(201).json({
      message: "Exam submitted successfully ✅",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});


// =========================================================
//              USER RESULTS + DASHBOARD STATS
// =========================================================

// ---------- USER: LIST AVAILABLE EXAMS ----------
router.get("/user/exams", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Only users can access this" });

    const exams = await Exam.find({ isActive: true })
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    const results = await ExamResult.find({ userId: req.user.userId }).select(
      "examId",
    );
    const attemptedExamIds = results
      .map((r) => r.examId?.toString())
      .filter(Boolean);

    const requests = await ReattemptRequest.find({
      userId: req.user.userId,
      status: { $in: ["pending", "approved"] },
    }).select("examId status used");

    // requestMap  -> pending / approved (unused) requests
    // usedMap     -> exams whose one reattempt is already consumed
    const requestMap = {};
    const usedMap = {};
    requests.forEach((r) => {
      const key = r.examId.toString();
      if (r.status === "approved" && r.used) {
        usedMap[key] = true;
      } else {
        requestMap[key] = r.status;
      }
    });

    const now = new Date();

    const formatted = exams.map((e, idx) => {
      const examIdStr = e._id.toString();
      const attempted = attemptedExamIds.includes(examIdStr);
      const requestStatus = requestMap[examIdStr] || null;
      const reattemptUsed = !!usedMap[examIdStr];

      // Fallback for older exams
      const startTime = e.startTime ? new Date(e.startTime) : new Date(0);
      const endTime = e.endTime
        ? new Date(e.endTime)
        : new Date(8640000000000000);

      let canAttempt = true;
      let statusMessage = "available";

      if (requestStatus === "approved") {
        // Approved reattempt bypasses the time window
        canAttempt = true;
        statusMessage = "available";
      } else if (now < startTime) {
        canAttempt = false;
        statusMessage = "not_started";
      } else if (now > endTime) {
        canAttempt = false;
        statusMessage = "ended";
      } else if (attempted) {
        canAttempt = false;
        statusMessage = "attempted";
      }

      return {
        _id: e._id,
        step: `STEP ${String(idx + 1).padStart(2, "0")}`,
        title: e.title,
        description: e.description || e.courseId?.name || "",
        duration: e.duration,
        passPercentage: e.passPercentage,
        questionCount: e.questionIds?.length || 0,
        courseName: e.courseId?.name || "",
        subjectName: e.subjectId?.name || "",
        startTime: e.startTime,
        endTime: e.endTime,
        attempted,
        requestStatus,
        reattemptUsed,
        canAttempt,
        statusMessage,
      };
    });

    res.json(formatted);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- USER: MY RESULTS LIST ----------
router.get("/user/results", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const results = await ExamResult.find({ userId: req.user.userId })
      .populate("examId", "title")
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    res.json(results);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- USER: MY RESULT DETAIL ----------
router.get("/user/results/:id", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const result = await ExamResult.findById(req.params.id)
      .populate("examId", "title")
      .populate("courseId", "name")
      .populate("subjectId", "name");

    if (!result) return res.status(404).json({ message: "Result not found" });
    if (result.userId.toString() !== req.user.userId) {
      return res.status(403).json({ message: "Not your result" });
    }

    res.json(result);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ---------- USER: DASHBOARD STATS ----------
router.get("/user/dashboard/stats", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const userId = req.user.userId;
    const total = await ExamResult.countDocuments({ userId });
    const passed = await ExamResult.countDocuments({ userId, status: "Pass" });
    const failed = await ExamResult.countDocuments({ userId, status: "Fail" });
    const pending = await ExamResult.countDocuments({ userId, status: "pending" });

    res.json({ total, passed, failed, pending });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  USER: TICKETS
// =========================================================

// LIST own tickets
router.get("/user/tickets", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Users only" });

    const tickets = await SupportTicket.find({ userId: req.user.userId })
      .sort({ createdAt: -1 });

    res.json(tickets);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// CREATE ticket
router.post("/user/tickets", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Users only" });

    const { question } = req.body;
    if (!question || !question.trim())
      return res.status(400).json({ message: "Question required" });

    const ticket = await SupportTicket.create({
      userId: req.user.userId,        // From the token
      question: question.trim(),
    });

    res.status(201).json({ message: "Ticket submitted ✅", data: ticket });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//              USER REATTEMPT REQUESTS
// =========================================================

// USER: Submit a retake request
router.post(
  "/user/exams/:id/reattempt-request",
  authMiddleware,
  async (req, res) => {
    try {
      if (req.user.role !== "user")
        return res.status(403).json({ message: "Users only" });

      const { reason } = req.body;
      if (!reason || !reason.trim())
        return res.status(400).json({ message: "Reason is required" });

      const examId = req.params.id;

      // Check user has attempted
      const existingResult = await ExamResult.findOne({
        userId: req.user.userId,
        examId,
      });
      if (!existingResult)
        return res
          .status(400)
          .json({ message: "You have not attempted this exam" });

      // Only one reattempt allowed: look for pending / approved (used or unused)
      const active = await ReattemptRequest.findOne({
        userId: req.user.userId,
        examId,
        status: { $in: ["pending", "approved"] },
      });

      if (active) {
        if (active.status === "pending") {
          return res
            .status(400)
            .json({ message: "Your request is already pending" });
        }
        if (active.used) {
          return res.status(400).json({
            message: "You have already used your one reattempt for this exam",
          });
        }
        return res.status(400).json({
          message: "Your reattempt is already approved. You can start it now.",
        });
      }

      const request = await ReattemptRequest.create({
        userId: req.user.userId,
        examId,
        resultId: existingResult._id,
        reason: reason.trim(),
      });

      res
        .status(201)
        .json({ message: "Request submitted successfully", data: request });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  },
);

// USER: own reattempt requests
router.get("/user/reattempt-requests", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Users only" });

    const requests = await ReattemptRequest.find({ userId: req.user.userId })
      .populate("examId", "title")
      .sort({ createdAt: -1 });

    res.json(requests);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ADMIN: list requests
router.get("/admin/reattempt-requests", authMiddleware, async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status) filter.status = status;

    const requests = await ReattemptRequest.find(filter)
      .populate("userId", "nameEnglish rollNumber mobileNumber")
      .populate("examId", "title")
      .sort({ createdAt: -1 });

    res.json(requests);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// ADMIN: approve / reject
router.put(
  "/admin/reattempt-requests/:id",
  authMiddleware,
  async (req, res) => {
    try {
      const { status, adminNote } = req.body;

      if (!["approved", "rejected"].includes(status))
        return res.status(400).json({ message: "Invalid status" });

      const existingRequest = await ReattemptRequest.findById(req.params.id);
      if (!existingRequest)
        return res.status(404).json({ message: "Request not found" });

      if (existingRequest.used && status !== existingRequest.status) {
        return res.status(409).json({
          message: "A used reattempt request cannot be changed",
        });
      }

      if (status === "approved") {
        const otherApprovedRequest = await ReattemptRequest.findOne({
          _id: { $ne: existingRequest._id },
          userId: existingRequest.userId,
          examId: existingRequest.examId,
          status: "approved",
        });
        if (otherApprovedRequest) {
          return res.status(409).json({
            message: "This user already has an approved reattempt",
          });
        }
      }

      const request = await ReattemptRequest.findByIdAndUpdate(
        req.params.id,
        {
          status,
          adminNote: adminNote || "",
          respondedBy: req.user.email || "admin",
          respondedAt: new Date(),
        },
        { new: true },
      )
        .populate("userId", "nameEnglish rollNumber")
        .populate("examId", "title");

      if (!request)
        return res.status(404).json({ message: "Request not found" });

      res.json({ message: `Request ${status}`, data: request });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  },
);

// =========================================================
//                  COURSE PROFORMA (Data Entry)
// =========================================================

// CREATE
router.post("/course-proforma", authMiddleware, async (req, res) => {
  try {
    const data = await CourseProforma.create({
      ...req.body,
      createdBy: req.user.email || "admin",
    });
    res.status(201).json({
      message: "Record created successfully",
      data,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL
router.get("/course-proforma", authMiddleware, async (req, res) => {
  try {
    const records = await CourseProforma.find().sort({ createdAt: -1 });
    res.json(records);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// GET ONE
router.get("/course-proforma/:id", authMiddleware, async (req, res) => {
  try {
    const record = await CourseProforma.findById(req.params.id);
    if (!record) return res.status(404).json({ message: "Not found" });
    res.json(record);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE
router.put("/course-proforma/:id", authMiddleware, async (req, res) => {
  try {
    const record = await CourseProforma.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );
    if (!record) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Record updated successfully", data: record });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE
router.delete("/course-proforma/:id", authMiddleware, async (req, res) => {
  try {
    const record = await CourseProforma.findByIdAndDelete(req.params.id);
    if (!record) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Record deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  CERTIFICATES
// =========================================================

router.post("/certificates", authMiddleware, async (req, res) => {
  try {
    const cert = await Certificate.create({
      ...req.body,
      createdBy: req.user.email || "admin",
    });
    res.status(201).json({ message: "Certificate created successfully", data: cert });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/certificates", authMiddleware, async (req, res) => {
  try {
    const certs = await Certificate.find().sort({ createdAt: -1 });
    res.json(certs);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/certificates/:id", authMiddleware, async (req, res) => {
  try {
    const cert = await Certificate.findById(req.params.id);
    if (!cert) return res.status(404).json({ message: "Not found" });
    res.json(cert);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/certificates/:id", authMiddleware, async (req, res) => {
  try {
    const cert = await Certificate.findByIdAndDelete(req.params.id);
    if (!cert) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Certificate deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//              TRAINING CERTIFICATES
// =========================================================

router.post("/training-certificates", authMiddleware, async (req, res) => {
  try {
    const cert = await TrainingCertificate.create({
      ...req.body,
      createdBy: req.user.email || "admin",
    });
    res.status(201).json({
      message: "Training certificate created successfully",
      data: cert,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/training-certificates", authMiddleware, async (req, res) => {
  try {
    const certs = await TrainingCertificate.find().sort({ createdAt: -1 });
    res.json(certs);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/training-certificates/:id", authMiddleware, async (req, res) => {
  try {
    const cert = await TrainingCertificate.findById(req.params.id);
    if (!cert) return res.status(404).json({ message: "Not found" });
    res.json(cert);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/training-certificates/:id", authMiddleware, async (req, res) => {
  try {
    const cert = await TrainingCertificate.findByIdAndDelete(req.params.id);
    if (!cert) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Training certificate deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//              TRANSLATE (English -> Hindi)
// =========================================================

router.post("/translate", authMiddleware, async (req, res) => {
  try {
    const { text, target = "hi" } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({ message: "Text is required" });
    }

    // MyMemory API — free, no key
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text.trim()
    )}&langpair=en|${target}`;

    const response = await fetch(url);
    const data = await response.json();

    if (
      !data.responseData ||
      !data.responseData.translatedText ||
      data.responseStatus !== 200
    ) {
      return res.status(500).json({ message: "Translation failed" });
    }

    res.json({ translated: data.responseData.translatedText });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// BULK CREATE
router.post("/training-certificates/bulk", authMiddleware, async (req, res) => {
  try {
    const { certificates, watermark, signatures } = req.body;

    if (!Array.isArray(certificates) || certificates.length === 0) {
      return res.status(400).json({ message: "Certificates array required" });
    }

    // Apply the shared watermark and signatures to all certificates
    const commonWatermark = watermark || "";
    const commonSignatures = Array.isArray(signatures) ? signatures : [];

    const created = [];
    const failed = [];

    for (let i = 0; i < certificates.length; i++) {
      const cert = certificates[i];
      try {
        if (!cert.traineeName || !cert.trainingCourse) {
          failed.push({ row: i + 1, error: "Missing trainee name or course" });
          continue;
        }

        const doc = await TrainingCertificate.create({
          ...cert,
          watermark: commonWatermark,
          signatures: commonSignatures,
          createdBy: req.user.email || "admin",
        });
        created.push(doc);
      } catch (err) {
        failed.push({ row: i + 1, error: err.message });
      }
    }

    res.status(201).json({
      message: `${created.length} certificates created${
        failed.length ? `, ${failed.length} failed` : ""
      }`,
      created: created.length,
      failed,
      data: created,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//              COMPLETION CERTIFICATES — BULK
// =========================================================

router.post("/certificates/bulk", authMiddleware, async (req, res) => {
  try {
    const { certificates, watermark, signatures } = req.body;

    if (!Array.isArray(certificates) || certificates.length === 0) {
      return res.status(400).json({ message: "Certificates array required" });
    }

    const commonWatermark = watermark || "";
    const commonSignatures = Array.isArray(signatures) ? signatures : [];

    const created = [];
    const failed = [];

    for (let i = 0; i < certificates.length; i++) {
      const cert = certificates[i];
      try {
        // Only name and certificateId are required
        if (!cert.name || !cert.certificateId) {
          failed.push({ row: i + 1, error: "Missing name or certificate ID" });
          continue;
        }

        const doc = await Certificate.create({
          ...cert,
          score: Number(cert.score) || 0, // 👈 Default to 0 when empty
          grade: cert.grade || "", // 👈 Default to an empty string when empty
          quizName: cert.quizName || "", // 👈 Default to an empty string when empty
          watermark: commonWatermark,
          signatures: commonSignatures,
          createdBy: req.user.email || "admin",
        });
        created.push(doc);
      } catch (err) {
        failed.push({ row: i + 1, error: err.message });
      }
    }

    res.status(201).json({
      message: `${created.length} certificates created${
        failed.length ? `, ${failed.length} failed` : ""
      }`,
      created: created.length,
      failed,
      data: created,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  TRAINING FEEDBACK
// =========================================================

const computeAverage = (feedback) => {
  const sections = [
    feedback.curriculum,
    feedback.instructorRating,
    feedback.methodology,
    feedback.classroom,
    feedback.barrack,
    feedback.food,
    feedback.hygiene,
    feedback.online,
    feedback.physical,
    feedback.women,
    feedback.discipline,
    feedback.learning,
  ];
  let sum = 0;
  let count = 0;
  sections.forEach((sec) => {
    if (!sec) return;
    Object.values(sec).forEach((v) => {
      const num = parseInt(v, 10);
      if (!isNaN(num) && num >= 1 && num <= 5) {
        sum += num;
        count++;
      }
    });
  });
  return count > 0 ? Number((sum / count).toFixed(2)) : 0;
};

const getUserFeedbackPayload = (body) => {
  const {
    _id,
    userId,
    adminReviewed,
    adminReviewedBy,
    adminReviewedAt,
    averageRating,
    createdBy,
    createdAt,
    updatedAt,
    __v,
    adminCategory,
    adminPriority,
    assignedTo,
    actionTaken,
    adminStatus,
    resolutionRemarks,
    verifiedBy,
    reopened,
    ...payload
  } = body;
  return payload;
};

const getAdminFeedbackPayload = (body) => {
  const {
    _id,
    userId,
    adminReviewed,
    adminReviewedBy,
    adminReviewedAt,
    averageRating,
    createdBy,
    createdAt,
    updatedAt,
    __v,
    ...payload
  } = body;
  return payload;
};

const getUserFeedbackResponse = (feedback) => {
  const data = feedback.toObject();
  const {
    userId,
    adminCategory,
    adminPriority,
    assignedTo,
    actionTaken,
    adminStatus,
    resolutionRemarks,
    verifiedBy,
    reopened,
    adminReviewed,
    adminReviewedBy,
    adminReviewedAt,
    ...userData
  } = data;
  return userData;
};

router.post(
  "/feedback",
  authMiddleware,
  authMiddleware.adminOnly,
  async (req, res) => {
    try {
      const payload = getAdminFeedbackPayload(req.body);
      const data = await Feedback.create({
        ...payload,
        averageRating: computeAverage(payload),
        createdBy: req.user.email || "admin",
      });
      res.status(201).json({ message: "Feedback submitted successfully", data });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

router.get(
  "/feedback",
  authMiddleware,
  authMiddleware.adminOnly,
  async (req, res) => {
    try {
      const data = await Feedback.find().sort({ createdAt: -1 });
      res.json(data);
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

router.get(
  "/feedback/:id",
  authMiddleware,
  authMiddleware.adminOnly,
  async (req, res) => {
    try {
      const data = await Feedback.findById(req.params.id);
      if (!data) return res.status(404).json({ message: "Not found" });
      res.json(data);
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

router.put(
  "/feedback/:id",
  authMiddleware,
  authMiddleware.adminOnly,
  async (req, res) => {
    try {
      const payload = getAdminFeedbackPayload(req.body);
      const existing = await Feedback.findById(req.params.id);
      if (!existing) return res.status(404).json({ message: "Not found" });
      const avg = computeAverage({ ...existing.toObject(), ...payload });
      const data = await Feedback.findByIdAndUpdate(
        req.params.id,
        {
          ...payload,
          averageRating: avg,
          adminReviewed: true,
          adminReviewedBy: req.user.email || "admin",
          adminReviewedAt: new Date(),
        },
        { new: true, runValidators: true }
      );
      res.json({ message: "Feedback updated", data });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

router.delete(
  "/feedback/:id",
  authMiddleware,
  authMiddleware.adminOnly,
  async (req, res) => {
    try {
      const data = await Feedback.findByIdAndDelete(req.params.id);
      if (!data) return res.status(404).json({ message: "Not found" });
      res.json({ message: "Feedback deleted" });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

// =========================================================
//              USER FEEDBACK (own submissions)
// =========================================================

// USER: create own feedback
router.post("/user/feedback", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Users only" });

    const feedbackPayload = getUserFeedbackPayload(req.body);
    const avg = computeAverage(feedbackPayload);
    const data = await Feedback.create({
      ...feedbackPayload,
      userId: req.user.userId,
      averageRating: avg,
      adminReviewed: false,
      createdBy: req.user.email || "user",
    });
    res.status(201).json({
      message: "Feedback submitted successfully",
      data: getUserFeedbackResponse(data),
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// USER: list own feedbacks
router.get("/user/feedback", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Users only" });

    const data = await Feedback.find({ userId: req.user.userId }).sort({
      createdAt: -1,
    });
    res.json(data.map(getUserFeedbackResponse));
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// USER: update own feedback
router.put("/user/feedback/:id", authMiddleware, async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Users only" });

    const existing = await Feedback.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: "Not found" });

    if (existing.userId?.toString() !== req.user.userId) {
      return res.status(403).json({ message: "Not your feedback" });
    }

    const feedbackPayload = getUserFeedbackPayload(req.body);
    const avg = computeAverage({
      ...existing.toObject(),
      ...feedbackPayload,
    });
    const data = await Feedback.findByIdAndUpdate(
      req.params.id,
      {
        ...feedbackPayload,
        averageRating: avg,
        adminReviewed: false,
        adminReviewedBy: "",
        adminReviewedAt: null,
      },
      { new: true, runValidators: true }
    );
    res.json({
      message: "Feedback updated successfully",
      data: getUserFeedbackResponse(data),
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// -------------------- ADMIN DASBOARD ----------------

router.get("/admin/dashboard", authMiddleware, async (req, res) => {
  try {
    // User stats (already available in /stats, but included here as well)
    const totalUsers = await BioData.countDocuments();
    const unverified = await BioData.countDocuments({ status: "unverified" });
    const verified = await BioData.countDocuments({ status: "verified" });
    const blocked = await BioData.countDocuments({ status: "blocked" });

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayRegistered = await BioData.countDocuments({
      createdAt: { $gte: today },
    });

    // Exam stats
    const totalExams = await Exam.countDocuments();
    const totalAttempts = await ExamResult.countDocuments();
    const passCount = await ExamResult.countDocuments({ status: "Pass" });
    const failCount = await ExamResult.countDocuments({ status: "Fail" });
    const pendingCount = await ExamResult.countDocuments({ status: "pending" });

    // Averages
    const allResults = await ExamResult.find().select("percentage");
    const avgScore =
      allResults.length > 0
        ? Math.round(
            allResults.reduce((s, r) => s + (r.percentage || 0), 0) /
              allResults.length,
          )
        : 0;

    // Content
    const totalCourses = await Course.countDocuments();
    const totalSubjects = await Subject.countDocuments();
    const totalLessons = await Lesson.countDocuments();
    const totalQuestions = await Question.countDocuments();

    // Support
    const pendingTickets = await SupportTicket.countDocuments({
      status: "pending",
    });
    const answeredTickets = await SupportTicket.countDocuments({
      status: "answered",
    });

    // Reattempt
    const pendingReattempts = await ReattemptRequest.countDocuments({
      status: "pending",
    });

    // Certificates
    const totalCertificates = await Certificate.countDocuments();
    const totalTrainingCerts = await TrainingCertificate.countDocuments();

    // Feedback
    const totalFeedback = await Feedback.countDocuments();
    const allFeedback = await Feedback.find().select("averageRating");
    const avgFeedback =
      allFeedback.length > 0
        ? Number(
            (
              allFeedback.reduce((s, f) => s + (f.averageRating || 0), 0) /
              allFeedback.length
            ).toFixed(2),
          )
        : 0;

    // Recent members (latest 5)
    const recentMembers = await BioData.find()
      .select("nameEnglish rollNumber zone status photo createdAt")
      .sort({ createdAt: -1 })
      .limit(5);

    // Recent tickets (latest 3)
    const recentTickets = await SupportTicket.find()
      .populate("userId", "nameEnglish rollNumber")
      .sort({ createdAt: -1 })
      .limit(3);

    // Recent reattempt requests (latest 3)
    const recentReattempts = await ReattemptRequest.find()
      .populate("userId", "nameEnglish rollNumber")
      .populate("examId", "title")
      .sort({ createdAt: -1 })
      .limit(3);

    res.json({
      users: {
        total: totalUsers,
        unverified,
        verified,
        blocked,
        todayRegistered,
      },
      exams: {
        total: totalExams,
        attempts: totalAttempts,
        pass: passCount,
        fail: failCount,
        pending: pendingCount,
        avgScore,
      },
      content: {
        courses: totalCourses,
        subjects: totalSubjects,
        lessons: totalLessons,
        questions: totalQuestions,
      },
      support: {
        pending: pendingTickets,
        answered: answeredTickets,
      },
      reattempts: {
        pending: pendingReattempts,
      },
      certificates: {
        completion: totalCertificates,
        training: totalTrainingCerts,
        total: totalCertificates + totalTrainingCerts,
      },
      feedback: {
        total: totalFeedback,
        avgRating: avgFeedback,
      },
      recentMembers,
      recentTickets,
      recentReattempts,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  GUEST LECTURE ROUTES
// =========================================================

// CREATE
router.post("/guest-lectures", authMiddleware, async (req, res) => {
  try {
    const data = await GuestLecture.create({
      ...req.body,
      createdBy: req.user.email || "admin",
    });
    res.status(201).json({ message: "Lecture added successfully ✅", data });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL
router.get("/guest-lectures", authMiddleware, async (req, res) => {
  try {
    const data = await GuestLecture.find().sort({ date: -1 });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE (NEW ADDED)
router.put("/guest-lectures/:id", authMiddleware, async (req, res) => {
  try {
    const updated = await GuestLecture.findByIdAndUpdate(
      req.params.id,
      { ...req.body },
      { new: true, runValidators: true }
    );
    if (!updated) return res.status(404).json({ message: "Lecture not found" });
    res.json({ message: "Lecture updated successfully ✅", data: updated });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE
router.delete("/guest-lectures/:id", authMiddleware, async (req, res) => {
  try {
    await GuestLecture.findByIdAndDelete(req.params.id);
    res.json({ message: "Lecture deleted successfully ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// =========================================================
//                  FACULTY MEMBER ROUTES
// =========================================================

// CREATE (Add Faculty Member)
router.post("/faculty-members", authMiddleware, async (req, res) => {
  try {
    const { uimNumber } = req.body;

    // Check if UIM Number is already used
    const existing = await FacultyMember.findOne({ uimNumber: uimNumber.trim() });
    if (existing) {
      return res.status(400).json({ message: "This UIM Number is already in use." });
    }

    const member = await FacultyMember.create({
      ...req.body,
      uimNumber: uimNumber.trim(),
      createdBy: req.user.email || "admin",
    });

    res.status(201).json({
      message: "Faculty member added successfully ✅",
      data: member,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// LIST ALL (Get all faculty members)
router.get("/faculty-members", authMiddleware, async (req, res) => {
  try {
    const members = await FacultyMember.find().sort({ createdAt: -1 });
    res.json(members);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// UPDATE (Edit Faculty Member)
router.put("/faculty-members/:id", authMiddleware, async (req, res) => {
  try {
    const { uimNumber } = req.body;

    // Agar UIM change ho raha hai to check karo ki naya wala duplicate na ho
    if (uimNumber) {
      const existing = await FacultyMember.findOne({
        uimNumber: uimNumber.trim(),
        _id: { $ne: req.params.id },
      });
      if (existing) {
        return res.status(400).json({ message: "This UIM Number is already in use by another member." });
      }
    }

    const updateData = { ...req.body };
    if (uimNumber) updateData.uimNumber = uimNumber.trim();

    const member = await FacultyMember.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!member) {
      return res.status(404).json({ message: "Faculty member not found" });
    }

    res.json({
      message: "Faculty member updated successfully ✅",
      data: member,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// DELETE (Remove Faculty Member)
router.delete("/faculty-members/:id", authMiddleware, async (req, res) => {
  try {
    const member = await FacultyMember.findByIdAndDelete(req.params.id);
    if (!member) {
      return res.status(404).json({ message: "Faculty member not found" });
    }
    res.json({ message: "Faculty member deleted successfully ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

module.exports = router;
