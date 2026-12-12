const express = require("express");
const bcrypt = require("bcryptjs");
const BioData = require("../../models/BioData");
const { isValidPassword } = require("../../utils/passwordPolicy");

const router = express.Router();

router.get("/user/profile", async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const user = await BioData.findById(req.user.userId).select("-password");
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

    const { newPassword, confirmPassword } = req.body;

    if (!newPassword || !confirmPassword)
      return res.status(400).json({ message: "All fields required" });

    if (newPassword !== confirmPassword)
      return res.status(400).json({ message: "Passwords don't match" });

    if (!isValidPassword(newPassword))
      return res.status(400).json({
        message: "Password must be at least 12 characters and no more than 72 UTF-8 bytes",
      });

    const user = await BioData.findById(req.user.userId);
    if (!user) return res.status(404).json({ message: "User not found" });

    user.password = await bcrypt.hash(newPassword, 12);
    await user.save();

    res.json({ message: "✅ Password updated successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

module.exports = router;
