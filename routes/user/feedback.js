const express = require("express");
const Feedback = require("../../models/Feedback");
const { computeAverage, getUserFeedbackPayload, getUserFeedbackResponse } = require("../shared/feedback");

const router = express.Router();

router.post("/user/feedback", async (req, res) => {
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

router.get("/user/feedback", async (req, res) => {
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

router.put("/user/feedback/:id", async (req, res) => {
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

module.exports = router;
