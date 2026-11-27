const express = require("express");
const SupportTicket = require("../../models/SupportTicket");
const authMiddleware = require("../../middleware/authMiddleware");

const router = express.Router();

router.post(
  "/support/tickets",
  authMiddleware,
  authMiddleware.userOnly,
  async (req, res) => {
    try {
      const { question } = req.body;

      if (typeof question !== "string" || !question.trim()) {
        return res.status(400).json({ message: "Question is required" });
      }

      const ticket = await SupportTicket.create({
        userId: req.user.userId,
        question: question.trim(),
      });

      res.status(201).json({
        message: "Ticket submitted successfully ✅",
        data: ticket,
      });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  },
);

router.get("/user/tickets", async (req, res) => {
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

router.post("/user/tickets", async (req, res) => {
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

module.exports = router;
