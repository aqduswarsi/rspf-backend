const express = require("express");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const Admin = require("../../models/Admin");
const BioData = require("../../models/BioData");
const Course = require("../../models/Course");
const Subject = require("../../models/Subject");
const Lesson = require("../../models/Lesson");
const Question = require("../../models/Question");
const ExamResult = require("../../models/ExamResult");
const SupportTicket = require("../../models/SupportTicket");
const ReattemptRequest = require("../../models/ReattemptRequest");
const Certificate = require("../../models/Certificate");
const TrainingCertificate = require("../../models/TrainingCertificate");
const Feedback = require("../../models/Feedback");
const Exam = require("../../models/Exam");
const { isValidPassword } = require("../../utils/passwordPolicy");
const authMiddleware = require("../../middleware/authMiddleware");
const { validateClassId } = require("../../utils/trainingClassValidation");
const { assignEnrollmentNumberIfMissing } = require("../../utils/traineeEnrollment");
const {
  assignTraineeRollNumberIfMissing,
  createVerifiedTrainee,
  issueCredentialsForUser,
} = require("../../utils/traineeCredentials");

const { validateRegistration } = require("../../utils/traineePassword");
const router = express.Router();

router.post("/admin/register", authMiddleware.superAdminOnly, async (req, res) => {
  try {
    const { name, email, password, phone, designation } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string"
    ) {
      return res.status(400).json({ message: "Name, email, and password are required" });
    }

    if (!isValidPassword(password)) {
      return res.status(400).json({
        message: "Password must be at least 12 characters and no more than 72 UTF-8 bytes",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = await Admin.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(400).json({ message: "Email already registered" });
    }

    const hashed = await bcrypt.hash(password, 12);

    const admin = await Admin.create({
      name: name.trim(),
      email: normalizedEmail,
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

router.get("/admin/profile", async (req, res) => {
  try {
    const admin = await Admin.findById(req.user.userId).select("-password");
    if (!admin) return res.status(404).json({ message: "Admin not found" });
    res.json(admin);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/admin/profile", async (req, res) => {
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

router.put("/admin/change-password", async (req, res) => {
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

    if (!isValidPassword(newPassword)) {
      return res
        .status(400)
        .json({
          message: "Password must be at least 12 characters and no more than 72 UTF-8 bytes",
        });
    }

    const admin = await Admin.findById(req.user.userId);
    if (!admin) return res.status(404).json({ message: "Admin not found" });

    admin.password = await bcrypt.hash(newPassword, 12);
    await admin.save();

    res.json({ message: "Password changed ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/admin/all", async (req, res) => {
  try {
    const admins = await Admin.find()
      .select("-password")
      .sort({ createdAt: -1 });
    res.json(admins);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/admin/:id", authMiddleware.superAdminOnly, async (req, res) => {
  try {
    if (req.params.id === req.user.userId) {
      return res.status(400).json({ message: "You cannot delete your own account" });
    }

    const admin = await Admin.findById(req.params.id);
    if (!admin) return res.status(404).json({ message: "Admin not found" });
    if (admin.role === "superadmin") {
      return res.status(403).json({ message: "Superadmin accounts cannot be deleted here" });
    }

    await admin.deleteOne();
    res.json({ message: "Admin deleted" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

const issueTraineeCredentials = async (req, res) => {
  try {
    const result = await issueCredentialsForUser(req.params.id, {
      expectedStatus: "verified",
    });
    if (!result) {
      const user = await BioData.findById(req.params.id).select("status");
      if (!user) return res.status(404).json({ message: "User not found" });
      if (user.status === "verified") {
        return res.status(409).json({
          message: "Trainee details changed concurrently. Refresh and retry.",
        });
      }
      return res.status(409).json({
        message: "IDs can only be issued to verified trainees",
      });
    }

    const data = result.user.toObject();
    delete data.password;
    res.json({
      message: "Trainee IDs are complete.",
      data,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
};

router.post("/users/:id/issue-credentials", issueTraineeCredentials);
router.put("/users/:id/password", issueTraineeCredentials);

router.post("/users/:id/assign-enrollment-number", async (req, res) => {
  try {
    const user = await BioData.findById(req.params.id).select(
      "status enrollmentNumber",
    );
    if (!user) return res.status(404).json({ message: "User not found" });
    if (user.status !== "verified") {
      return res.status(409).json({
        message: "Enrollment numbers can only be assigned to verified trainees",
      });
    }

    const enrollmentNumber = await assignEnrollmentNumberIfMissing(
      req.params.id,
      { expectedStatus: "verified" },
    );
    if (!enrollmentNumber) {
      return res.status(409).json({
        message: "Trainee status changed. Refresh and retry.",
      });
    }

    const data = await BioData.findById(req.params.id).select("-password");
    res.json({
      message: "Enrollment number assigned",
      data,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/users/:id/generate-roll-number", async (req, res) => {
  try {
    const user = await BioData.findById(req.params.id).select(
      "status traineeRollNumber",
    );
    if (!user) return res.status(404).json({ message: "User not found" });
    if (user.status !== "verified") {
      return res.status(409).json({
        message: "Roll numbers can only be generated for verified trainees",
      });
    }

    const traineeRollNumber = await assignTraineeRollNumberIfMissing(
      req.params.id,
      { expectedStatus: "verified" },
    );
    if (!traineeRollNumber) {
      return res.status(409).json({
        message: "Trainee status changed. Refresh and retry.",
      });
    }

    const data = await BioData.findById(req.params.id).select("-password");
    res.json({
      message: "Trainee roll number assigned",
      data,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/users", async (req, res) => {
  try {
    if (
      Object.prototype.hasOwnProperty.call(req.body, "password") ||
      Object.prototype.hasOwnProperty.call(req.body, "registrationNumber") ||
      Object.prototype.hasOwnProperty.call(req.body, "traineeRollNumber") ||
      Object.prototype.hasOwnProperty.call(req.body, "enrollmentNumber") ||
      Object.prototype.hasOwnProperty.call(req.body, "mustChangePassword")
    ) {
      return res.status(400).json({
        message: "Credentials are generated automatically for new trainees",
      });
    }

    const userData = { ...req.body };
    if (userData.classId !== undefined) {
      const classResult = await validateClassId(userData.classId, true);
      if (classResult.error) {
        return res.status(400).json({ message: classResult.error });
      }
      userData.classId = classResult.classId;
    }

    if (userData.joiningDate !== undefined) {
      if (userData.joiningDate === null || userData.joiningDate === "") {
        userData.joiningDate = null;
      } else {
        const joiningDateValue = userData.joiningDate;
        if (typeof joiningDateValue !== "string") {
          return res.status(400).json({ message: "Joining date is invalid" });
        }
        const joiningDate = new Date(joiningDateValue);
        const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(joiningDateValue);
        if (
          Number.isNaN(joiningDate.getTime()) ||
          (isDateOnly &&
            joiningDate.toISOString().slice(0, 10) !== joiningDateValue)
        ) {
          return res.status(400).json({ message: "Joining date is invalid" });
        }
        userData.joiningDate = joiningDate;
      }
    }

    if (typeof userData.enrollmentBatch === "string") {
      userData.enrollmentBatch = userData.enrollmentBatch.trim();
    } else if (userData.enrollmentBatch !== undefined) {
      return res.status(400).json({ message: "Batch must be text" });
    }

    if (userData.enrollmentCourseId === "") {
      userData.enrollmentCourseId = null;
    }
    if (userData.enrollmentCourseId) {
      if (!mongoose.isValidObjectId(userData.enrollmentCourseId)) {
        return res.status(400).json({ message: "Invalid enrollment course" });
      }
      if (!userData.classId) {
        return res.status(400).json({
          message: "Assign a class before assigning an enrollment course",
        });
      }
      const course = await Course.findById(userData.enrollmentCourseId).select(
        "classIds",
      );
      if (!course) {
        return res.status(400).json({ message: "Enrollment course not found" });
      }
      if (
        !(course.classIds || []).some(
          (classId) => classId.toString() === userData.classId.toString(),
        )
      ) {
        return res.status(400).json({
          message: "Enrollment course must be assigned to the trainee's class",
        });
      }
      userData.enrollmentCourseId = course._id;
    }

    const error = validateRegistration(userData);
    if (error) return res.status(400).json({ message: error });
    const result = await createVerifiedTrainee({
      ...userData,
      status: "verified",
      verifiedBy: req.user.email || "admin",
      verifiedAt: new Date(),
    });
    const responseData = result.user.toObject();
    delete responseData.password;
    delete responseData.panLogin;

    res.status(201).json({
      message: "Trainee verified successfully.",
      data: responseData,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/users", async (req, res) => {
  try {
    const data = await BioData.find().sort({ createdAt: -1 });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/stats", async (req, res) => {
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

router.get("/admin/reattempt-requests", async (req, res) => {
  try {
    const { status } = req.query;
    const filter = {};
    if (status) filter.status = status;

    const requests = await ReattemptRequest.find(filter)
      .populate("userId", "nameEnglish traineeRollNumber rollNumber mobileNumber")
      .populate("examId", "title")
      .sort({ createdAt: -1 });

    res.json(requests);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put(
  "/admin/reattempt-requests/:id",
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

      if (existingRequest.status !== "pending") {
        return res.status(409).json({
          message: "This reattempt request has already been decided",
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
        .populate("userId", "nameEnglish traineeRollNumber rollNumber")
        .populate("examId", "title");

      if (!request)
        return res.status(404).json({ message: "Request not found" });

      res.json({ message: `Request ${status}`, data: request });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  },
);

router.get("/admin/dashboard", async (req, res) => {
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
      .select("nameEnglish traineeRollNumber rollNumber zone status photo createdAt")
      .sort({ createdAt: -1 })
      .limit(5);

    // Recent tickets (latest 3)
    const recentTickets = await SupportTicket.find()
      .populate("userId", "nameEnglish traineeRollNumber rollNumber")
      .sort({ createdAt: -1 })
      .limit(3);

    // Recent reattempt requests (latest 3)
    const recentReattempts = await ReattemptRequest.find()
      .populate("userId", "nameEnglish traineeRollNumber rollNumber")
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

module.exports = router;
