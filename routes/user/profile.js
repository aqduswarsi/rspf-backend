const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const path = require("path");
const fs = require("fs");
const { uploadDocuments } = require("../../middleware/uploadDocuments");
const BioData = require("../../models/BioData");
const { isValidPassword } = require("../../utils/passwordPolicy");
const getJwtSecret = require("../../utils/jwtSecret");
const Attendance = require("../../models/Attendance");

const router = express.Router();

router.get("/user/profile", async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const user = await BioData.findById(req.user.userId)
      .select("-password")
      .populate("enrollmentCourseId", "name");
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json(user);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/user/profile", async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can update this" });
    }
    if (Object.prototype.hasOwnProperty.call(req.body, "classId")) {
      return res.status(400).json({ message: "Class can only be assigned by an admin" });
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

router.put("/user/change-password", async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Users only" });

    const { currentPassword, newPassword, confirmPassword } = req.body;

    if (!currentPassword || !newPassword || !confirmPassword)
      return res.status(400).json({ message: "All fields required" });

    if (newPassword !== confirmPassword)
      return res.status(400).json({ message: "Passwords don't match" });

    if (!isValidPassword(newPassword))
      return res.status(400).json({
        message: "Password must be at least 12 characters and no more than 72 UTF-8 bytes",
      });

    const user = await BioData.findById(req.user.userId).select("+password");
    if (!user) return res.status(404).json({ message: "User not found" });

    let currentPasswordMatches = false;
    if (user.password) {
      currentPasswordMatches = await bcrypt.compare(
        currentPassword,
        user.password,
      );
    } else {
      const parts = String(user.dateOfBirth || "").split("-");
      const dobPassword =
        parts.length === 3 ? `${parts[2]}${parts[1]}${parts[0]}` : "";
      currentPasswordMatches =
        dobPassword !== "" && currentPassword === dobPassword;
    }
    if (!currentPasswordMatches) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }

    user.password = await bcrypt.hash(newPassword, 12);
    user.mustChangePassword = false;
    await user.save();

    const token = jwt.sign(
      {
        userId: user._id,
        phone: user.mobileNumber,
        name: user.nameEnglish,
        role: "user",
      },
      getJwtSecret(),
      { expiresIn: "30d" },
    );
    res.json({ message: "✅ Password updated successfully", token });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// Trainee apni attendance dekh sake (Read-only)
router.get("/user/attendance", async (req, res) => {
  try {
    // NOTE: Agar req.user nahi hai, toh check karo tumhara auth middleware req.user set karta hai ya nahi.
    const traineeId = req.user?._id || req.user?.id || req.user?.userId;

    if (!traineeId) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    // 1. Last 30 days history
    const history = await Attendance.find({ traineeId })
      .sort({ date: -1 })
      .limit(30)
      .select("date status leaveType remark");

    // 2. Summary nikaalo
    const allRecords = await Attendance.find({ traineeId }).select("status");

    let present = 0;
    let absent = 0;
    let leave = 0;
    let halfDay = 0;
    allRecords.forEach((r) => {
      if (r.status === "present") present++;
      else if (r.status === "absent") absent++;
      else if (r.status === "leave") leave++;
      else if (r.status === "half-day") halfDay++;
    });

    const totalMarked = present + absent + leave + halfDay;
    const attendanceDays = present + absent + halfDay;
    const percentage =
      attendanceDays > 0
        ? Number(
            (((present + halfDay / 2) / attendanceDays) * 100).toFixed(2),
          )
        : 0;

    res.json({
      summary: { present, absent, leave, halfDay, totalMarked, percentage },
      history,
    });
  } catch (err) {
    console.error("Trainee attendance error:", err);
    res.status(500).json({ message: "Failed to fetch attendance" });
  }
});

// 1. Trainee apne documents upload kare (max 5 files)
router.post(
  "/user/documents",
  uploadDocuments.array("documents", 5),
  async (req, res) => {
    try {
      const traineeId = req.user?._id || req.user?.id || req.user?.userId;
      if (!traineeId) return res.status(401).json({ message: "Unauthorized" });

      if (!req.files || req.files.length === 0) {
        return res.status(400).json({ message: "No files uploaded" });
      }

      let labels = req.body.labels || req.body.label || [];
      if (typeof labels === "string") {
        try {
          labels = JSON.parse(labels);
        } catch {
          labels = labels.split(",");
        }
      }

      const newDocs = req.files.map((f, idx) => ({
        label: (Array.isArray(labels) && labels[idx]) || f.originalname || "Document",
        fileName: f.filename,
        originalName: f.originalname,
        mimeType: f.mimetype,
        size: f.size,
      }));

      const updated = await BioData.findByIdAndUpdate(
        traineeId,
        { $push: { documents: { $each: newDocs } } },
        { new: true }
      ).select("documents");

      res.json({ message: "Documents uploaded", documents: updated?.documents || [] });
    } catch (err) {
      console.error("Document upload error:", err);
      res.status(500).json({ message: err.message || "Upload failed" });
    }
  }
);

// 2. Trainee apne documents ki list dekhe
router.get("/user/documents", async (req, res) => {
  try {
    const traineeId = req.user?._id || req.user?.id || req.user?.userId;
    if (!traineeId) return res.status(401).json({ message: "Unauthorized" });

    const user = await BioData.findById(traineeId).select("documents");
    res.json({ documents: user?.documents || [] });
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch documents" });
  }
});

// 3. Trainee apna document view kare (private, auth required)
router.get("/user/documents/:docId/file", async (req, res) => {
  try {
    const traineeId = req.user?._id || req.user?.id || req.user?.userId;
    if (!traineeId) return res.status(401).json({ message: "Unauthorized" });

    const user = await BioData.findById(traineeId).select("documents");
    const doc = user?.documents?.find((d) => String(d._id) === req.params.docId);
    if (!doc) return res.status(404).json({ message: "Document not found" });

    const filePath = path.join(__dirname, "..", "..", "private_uploads", "documents", doc.fileName);
    if (!fs.existsSync(filePath)) return res.status(404).json({ message: "File missing" });

    res.setHeader("Content-Type", doc.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${doc.originalName || doc.fileName}"`);
    res.sendFile(filePath);
  } catch (err) {
    res.status(500).json({ message: "Failed to open document" });
  }
});

// 4. Trainee apna document delete kare
router.delete("/user/documents/:docId", async (req, res) => {
  try {
    const traineeId = req.user?._id || req.user?.id || req.user?.userId;
    if (!traineeId) return res.status(401).json({ message: "Unauthorized" });

    const user = await BioData.findById(traineeId).select("documents");
    const doc = user?.documents?.find((d) => String(d._id) === req.params.docId);
    if (!doc) return res.status(404).json({ message: "Document not found" });

    const filePath = path.join(__dirname, "..", "..", "private_uploads", "documents", doc.fileName);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

    await BioData.findByIdAndUpdate(traineeId, {
      $pull: { documents: { _id: req.params.docId } },
    });

    res.json({ message: "Document deleted" });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete document" });
  }
});


module.exports = router;
