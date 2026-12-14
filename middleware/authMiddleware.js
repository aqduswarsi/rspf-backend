const jwt = require("jsonwebtoken");
const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const getJwtSecret = require("../utils/jwtSecret");

const authMiddleware = (req, res, next) => {
  const authHeader = req.header("Authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "No token, access denied" });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ message: "Invalid token" });
  }

  let secret;
  try {
    secret = getJwtSecret();
  } catch {
    return res.status(503).json({ message: "Authentication is not configured" });
  }

  try {
    req.user = jwt.verify(token, secret, {
      algorithms: ["HS256"],
    });
    next();
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      return res.status(401).json({ message: "Token expired" });
    }
    return res.status(401).json({ message: "Invalid token" });
  }
};

authMiddleware.adminOnly = async (req, res, next) => {
  if (!["admin", "superadmin"].includes(req.user?.role)) {
    return res.status(403).json({ message: "Admin access only" });
  }

  try {
    const admin = await Admin.findById(req.user.userId).select(
      "role isActive email",
    );
    if (!admin) {
      return res.status(401).json({ message: "Admin account no longer exists" });
    }
    if (admin.isActive === false) {
      return res.status(403).json({ message: "Admin account is disabled" });
    }
    if (!["admin", "superadmin"].includes(admin.role)) {
      return res.status(403).json({ message: "Admin access only" });
    }

    req.user.role = admin.role;
    req.user.email = admin.email;
    return next();
  } catch (err) {
    return next(err);
  }
};

authMiddleware.superAdminOnly = (req, res, next) => {
  if (req.user?.role !== "superadmin") {
    return res.status(403).json({ message: "Superadmin access only" });
  }
  return next();
};

authMiddleware.userOnly = async (req, res, next) => {
  if (req.user?.role !== "user") {
    return res.status(403).json({ message: "User access only" });
  }

  try {
    const user = await BioData.findById(req.user.userId).select(
      "status mobileNumber email nameEnglish classId mustChangePassword",
    );
    if (!user) {
      return res.status(401).json({ message: "User account no longer exists" });
    }
    if (user.status !== "verified") {
      return res.status(403).json({ message: "User account is not active" });
    }

    req.user.phone = user.mobileNumber;
    req.user.email = user.email;
    req.user.name = user.nameEnglish;
    req.user.classId = user.classId?.toString() || null;
    req.user.mustChangePassword = user.mustChangePassword === true;

    const requestPath = req.originalUrl.split("?")[0];
    const isProfileRead =
      req.method === "GET" && requestPath.endsWith("/api/user/profile");
    const isPasswordChange =
      req.method === "PUT" &&
      requestPath.endsWith("/api/user/change-password");
    if (
      req.user.mustChangePassword &&
      !isProfileRead &&
      !isPasswordChange
    ) {
      return res.status(403).json({
        message: "Change your temporary password before continuing.",
        mustChangePassword: true,
      });
    }

    return next();
  } catch (err) {
    return next(err);
  }
};

module.exports = authMiddleware;
