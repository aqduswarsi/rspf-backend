const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
require("dotenv").config();

const apiRoutes = require("./routes/api");
const authMiddleware = require("./middleware/authMiddleware");
const getJwtSecret = require("./utils/jwtSecret");

const app = express();
app.set("trust proxy", 1);
const configuredOrigins = (process.env.CORS_ORIGINS || "")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const allowedOrigins =
  configuredOrigins.length > 0
    ? new Set(configuredOrigins)
    : new Set(
        process.env.NODE_ENV === "production"
          ? []
          : ["http://localhost:3000", "http://localhost:5173"],
      );

app.disable("x-powered-by");
app.use(
  cors({
    origin(origin, callback) {
      callback(null, !origin || allowedOrigins.has(origin));
    },
  }),
);
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  next();
});
app.use(express.json({ limit: "5mb" })); // 📸 photo base64 ke liye limit badhaya


// ==================== ROUTES ====================
// Health check
app.get("/", (req, res) => res.json({ message: "RSPF API running 🚀" }));

// API routes are grouped by role and domain.
app.use("/api", apiRoutes);

// Profile (protected route test ke liye)
app.get("/api/profile", authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  if (!process.env.MONGO_URI) {
    throw new Error("MONGO_URI must be configured");
  }
  getJwtSecret();
  await mongoose.connect(process.env.MONGO_URI);
  console.log("✅ MongoDB Atlas Connected");
  app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
};

startServer().catch((err) => {
  console.error("❌ Server startup failed:", err.message);
  process.exitCode = 1;
});
