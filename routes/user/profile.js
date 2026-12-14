const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const BioData = require("../../models/BioData");
const { isValidPassword } = require("../../utils/passwordPolicy");
const getJwtSecret = require("../../utils/jwtSecret");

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

module.exports = router;
