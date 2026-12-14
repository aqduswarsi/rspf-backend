const express = require("express");
const bcrypt = require("bcryptjs");
const { rateLimit } = require("express-rate-limit");
const jwt = require("jsonwebtoken");
const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const Event = require("../models/Event");
const News = require("../models/News");
const Course = require("../models/Course");
const Subject = require("../models/Subject");
const Lesson = require("../models/Lesson");
const Question = require("../models/Question");
const ContactDetails = require("../models/ContactDetails");
const authMiddleware = require("../middleware/authMiddleware");
const { isValidPassword } = require("../utils/passwordPolicy");
const getJwtSecret = require("../utils/jwtSecret");

const router = express.Router();

const educationReadAccess = (req, res, next) => {
  authMiddleware(req, res, () => {
    const authorize =
      req.user?.role === "user"
        ? authMiddleware.userOnly
        : authMiddleware.adminOnly;
    return authorize(req, res, next);
  });
};

const getTraineeLoginIdentifier = ({ loginId, phone } = {}) =>
  typeof loginId === "string" && loginId.trim()
    ? loginId.trim()
    : typeof phone === "string"
      ? phone.trim()
      : "";

// Per IP, failed attempts only; accommodates shared training-centre IPs.
const loginIpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    message: "Too many failed login attempts. Try again in 15 minutes.",
  },
});

// Limiter 2: per trainee login ID, FAILED attempts only.
const loginIdLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) =>
    `trainee:${getTraineeLoginIdentifier(req.body).toUpperCase()}`,
  message: { message: "Too many failed attempts. Try again in 15 minutes." },
});

// Admin login: failed attempts only, per IP
const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many failed attempts. Try again in 15 minutes." },
});

router.post("/admin/login", adminLoginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    if (
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({ message: "Email and password required" });
    }
    if (Buffer.byteLength(password, "utf8") > 72) {
      return res.status(400).json({ message: "Invalid credentials" });
    }

    const admin = await Admin.findOne({
      email: email.trim().toLowerCase(),
    }).select("+password");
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
      getJwtSecret(),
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

// ---------- USER LOGIN (Registration number or phone + password/DOB) ----------
router.post(
  "/user/login",
  loginIpLimiter,
  loginIdLimiter,
  async (req, res) => {
    try {
      const { password } = req.body;
      const identifier = getTraineeLoginIdentifier(req.body);

      if (
        !identifier ||
        typeof password !== "string" ||
        !password
      ) {
        return res.status(400).json({ message: "Login ID and password required" });
      }
      if (Buffer.byteLength(password, "utf8") > 72) {
        return res.status(400).json({ message: "Invalid credentials" });
      }

      const registrationNumberPattern = /^RPSF-\d{4}-\d{4,}$/i;
      const userFilter = registrationNumberPattern.test(identifier)
        ? { registrationNumber: identifier.toUpperCase() }
        : { mobileNumber: identifier };
      const user = await BioData.findOne(userFilter).select("+password");
      if (!user) {
        return res.status(400).json({ message: "Invalid credentials" });
      }

      // Password check: custom password, or DOB (ddmmyyyy) fallback
      let passwordOk = false;

      if (user.password && user.password.length > 0) {
        passwordOk = await bcrypt.compare(password, user.password);
      } else {
        // DOB is stored as YYYY-MM-DD, password is DDMMYYYY
        const parts = String(user.dateOfBirth || "").split("-");
        const expected =
          parts.length === 3 ? `${parts[2]}${parts[1]}${parts[0]}` : "";
        passwordOk = expected !== "" && password === expected;
      }

      if (!passwordOk) {
        return res.status(400).json({ message: "Invalid credentials" });
      }

      // Status checks only AFTER the password is correct
      if (user.status === "blocked") {
        return res
          .status(403)
          .json({ message: "Account blocked. Contact admin." });
      }

      if (user.status !== "verified") {
        return res.status(403).json({ message: "Account not verified yet." });
      }

      const token = jwt.sign(
        {
          userId: user._id,
          phone: user.mobileNumber,
          registrationNumber: user.registrationNumber || "",
          mustChangePassword: user.mustChangePassword === true,
          name: user.nameEnglish,
          role: "user",
        },
        getJwtSecret(),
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
          registrationNumber: user.registrationNumber || "",
          mustChangePassword: user.mustChangePassword === true,
        },
      });
    } catch (err) {
      res.status(500).json({ message: "Server error" });
    }
  },
);

router.get("/events", async (req, res) => {
  try {
    const events = await Event.find().sort({ createdAt: -1 });
    res.json(events);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/news", async (req, res) => {
  try {
    const newsList = await News.find().sort({ createdAt: -1 });
    res.json(newsList);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/public/register", async (req, res) => {
  try {
    if (Object.prototype.hasOwnProperty.call(req.body, "classId")) {
      return res.status(400).json({ message: "Class can only be assigned by an admin" });
    }
    if (
      Object.prototype.hasOwnProperty.call(req.body, "registrationNumber") ||
      Object.prototype.hasOwnProperty.call(req.body, "traineeRollNumber") ||
      Object.prototype.hasOwnProperty.call(req.body, "enrollmentNumber") ||
      Object.prototype.hasOwnProperty.call(req.body, "joiningDate") ||
      Object.prototype.hasOwnProperty.call(req.body, "enrollmentCourseId") ||
      Object.prototype.hasOwnProperty.call(req.body, "enrollmentBatch") ||
      Object.prototype.hasOwnProperty.call(req.body, "mustChangePassword")
    ) {
      return res.status(400).json({
        message:
          "Registration and enrollment details are assigned by an administrator",
      });
    }

    const { nameEnglish, mobileNumber, declarationAccepted, password } =
      req.body;

    // Basic validation
    if (
      typeof nameEnglish !== "string" ||
      !nameEnglish.trim() ||
      typeof mobileNumber !== "string" ||
      !mobileNumber.trim()
    ) {
      return res.status(400).json({
        message: "Name and Mobile Number are required",
      });
    }

    if (!declarationAccepted) {
      return res.status(400).json({
        message: "Please accept the Declaration",
      });
    }

    if (password !== undefined && !isValidPassword(password)) {
      return res.status(400).json({
        message:
          "Password must be at least 12 characters and no more than 72 UTF-8 bytes",
      });
    }

    // Check duplicate mobile
    const normalizedMobileNumber = mobileNumber.trim();
    const existing = await BioData.findOne({
      mobileNumber: normalizedMobileNumber,
    });
    if (existing) {
      return res.status(400).json({
        message: "This mobile number is already registered",
      });
    }

    // Create with status unverified
    const bioData = await BioData.create({
      ...req.body,
      mobileNumber: normalizedMobileNumber,
      password: password ? await bcrypt.hash(password, 12) : "",
      status: "unverified",
    });

    res.status(201).json({
      message: "Registration successful! Please wait for admin verification.",
      data: {
        id: bioData._id,
        nameEnglish: bioData.nameEnglish,
        mobileNumber: bioData.mobileNumber,
        battalion: bioData.battalion,
        employeeNumber: bioData.employeeNumber,
      },
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/education/courses", educationReadAccess, async (req, res) => {
  try {
    const filter = {};
    if (req.user.role === "user") {
      if (!req.user.classId) return res.json([]);
      filter.classIds = req.user.classId;
    }

    const courseQuery = Course.find(filter);
    if (req.user.role === "user") courseQuery.select("-classIds");
    const courses = await courseQuery.sort({ createdAt: -1 });
    res.json(courses);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/education/subjects", educationReadAccess, async (req, res) => {
  try {
    const { courseId } = req.query;

    const filter = {};
    if (req.user.role === "user") {
      if (!req.user.classId) return res.json([]);
      const courses = await Course.find({ classIds: req.user.classId }).select(
        "_id",
      );
      const courseIds = courses.map((course) => course._id.toString());
      if (courseId && !courseIds.includes(courseId)) return res.json([]);
      filter.courseId = courseId || { $in: courses.map((course) => course._id) };
    } else if (courseId) {
      filter.courseId = courseId;
    }

    const subjects = await Subject.find(filter)
      .populate("courseId", "name")
      .sort({ createdAt: -1 });

    res.json(subjects);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/education/lessons", educationReadAccess, async (req, res) => {
  try {
    const { courseId, subjectId } = req.query;

    const filter = {};
    if (req.user.role === "user") {
      if (!req.user.classId) return res.json([]);
      const courses = await Course.find({ classIds: req.user.classId }).select(
        "_id",
      );
      const courseIds = courses.map((course) => course._id.toString());
      if (courseId && !courseIds.includes(courseId)) return res.json([]);
      filter.courseId = courseId || { $in: courses.map((course) => course._id) };
    } else if (courseId) {
      filter.courseId = courseId;
    }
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

router.get(
  "/education/exam/questions",
  educationReadAccess,
  async (req, res) => {
    try {
      const { courseId, subjectId, classId, type } = req.query;

      const filter = {};
      if (req.user.role === "user") {
        if (!req.user.classId) return res.json([]);
        const courses = await Course.find({
          classIds: req.user.classId,
        }).select("_id");
        const courseIds = courses.map((course) => course._id.toString());
        if (courseId && !courseIds.includes(courseId)) return res.json([]);
        filter.courseId =
          courseId || { $in: courses.map((course) => course._id) };
      } else if (courseId) {
        filter.courseId = courseId;
      }
      if (subjectId) filter.subjectId = subjectId;
      if (classId) {
        filter.$or = [{ classId: null }, { classId }];
      }
      if (type) filter.type = type;

      const questions = await Question.find(filter)
        .select("-correctAnswer")
        .populate("courseId", "name")
        .populate("classId", "name")
        .populate("subjectId", "name")
        .sort({ createdAt: -1 });

      res.json(questions);
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  },
);

router.get(
  "/education/exam/questions/:id",
  educationReadAccess,
  async (req, res) => {
    try {
      const question = await Question.findById(req.params.id)
        .select("-correctAnswer")
        .populate("courseId", "name")
        .populate("subjectId", "name");

      if (!question) {
        return res.status(404).json({ message: "Question not found" });
      }
      if (req.user.role === "user") {
        if (
          !req.user.classId ||
          !(await Course.exists({
            _id: question.courseId?._id || question.courseId,
            classIds: req.user.classId,
          }))
        ) {
          return res.status(404).json({ message: "Question not found" });
        }
      }

      res.json(question);
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  },
);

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

module.exports = router;
