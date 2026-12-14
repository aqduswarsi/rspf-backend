const express = require("express");
const BioData = require("../../models/BioData");
const Course = require("../../models/Course");
const Subject = require("../../models/Subject");
const Question = require("../../models/Question");
const ExamResult = require("../../models/ExamResult");
const ReattemptRequest = require("../../models/ReattemptRequest");
const Exam = require("../../models/Exam");
const ExamRegistration = require("../../models/ExamRegistration");
const authMiddleware = require("../../middleware/authMiddleware");
const { isRegistrationWindowOpen } = require("../../utils/examRegistration");

const router = express.Router();

const hideAnswerKeys = (result) => {
  const data = result.toObject();
  data.answers?.forEach((answer) => {
    delete answer.correctAnswer;
  });
  return data;
};

const courseHasClass = (course, classId) =>
  Boolean(
    classId &&
      course?.classIds?.some((id) => id.toString() === classId.toString()),
  );

router.post(
  "/education/exam/submit",
  authMiddleware,
  authMiddleware.userOnly,
  async (req, res) => {
  try {
    const { courseId, subjectId, answers } = req.body;
    const userId = req.user.userId;

    if (!courseId || !subjectId) {
      return res.status(400).json({ message: "Missing required fields" });
    }

    if (!Array.isArray(answers) || answers.length === 0) {
      return res.status(400).json({ message: "Answers are required" });
    }

    // Verify user
    const user = await BioData.findById(userId);
    if (!user) return res.status(404).json({ message: "User not found" });
    if (!user.classId) {
      return res.status(403).json({ message: "Your account has no assigned class" });
    }

    // Verify course
    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });
    if (!courseHasClass(course, user.classId)) {
      return res.status(403).json({ message: "Course is not available to your class" });
    }

    // Verify subject
    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ message: "Subject not found" });
    if (subject.courseId.toString() !== courseId.toString()) {
      return res
        .status(400)
        .json({ message: "Subject does not belong to this course" });
    }

    // Fetch all questions
    const questionIds = answers.map((a) => a.questionId);
    const questions = await Question.find({
      _id: { $in: questionIds },
      courseId,
      subjectId,
    });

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
        },
      );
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
      .populate("userId", "nameEnglish traineeRollNumber rollNumber mobileNumber presentAddress category")
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.status(201).json({
      message: "Exam submitted successfully ✅",
      data: hideAnswerKeys(populated),
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/user/exam-registrations", async (req, res) => {
  try {
    const trainee = await BioData.findById(req.user.userId).select(
      "nameEnglish registrationNumber traineeRollNumber status classId",
    );
    if (!trainee || trainee.status !== "verified") {
      return res.status(403).json({ message: "Only verified trainees can register" });
    }
    if (!trainee.classId) {
      return res.json({
        traineeName: trainee.nameEnglish || "",
        registrationNumber: trainee.registrationNumber || "",
        traineeRollNumber: trainee.traineeRollNumber || "",
        forms: [],
      });
    }

    const [applications, approvedReattempts] = await Promise.all([
      ExamRegistration.find({ userId: req.user.userId }).select(
        "examId status otherDetails adminNote reviewedAt",
      ),
      ReattemptRequest.find({
        userId: req.user.userId,
        status: "approved",
      }).select("examId"),
    ]);
    const applicationByExam = new Map(
      applications.map((application) => [
        application.examId.toString(),
        application,
      ]),
    );
    const now = new Date();
    const exams = await Exam.find({
      classId: trainee.classId,
      isActive: true,
      registrationRequired: true,
      _id: {
        $nin: approvedReattempts.map((request) => request.examId),
      },
      $or: [
        { registrationOpenAt: { $lte: now }, registrationCloseAt: { $gt: now } },
        { _id: { $in: applications.map((application) => application.examId) } },
      ],
    })
      .populate("courseId", "name classIds")
      .sort({ registrationOpenAt: -1 });

    const forms = exams
      .filter((exam) => courseHasClass(exam.courseId, trainee.classId))
      .map((exam) => {
        const application = applicationByExam.get(exam._id.toString());
        return {
          examId: exam._id,
          title: exam.title,
          examType: exam.examType,
          examDate: exam.startTime,
          courseName: exam.courseId?.name || "",
          registrationOpenAt: exam.registrationOpenAt,
          registrationCloseAt: exam.registrationCloseAt,
          windowOpen: isRegistrationWindowOpen(exam, now),
          registration: application
            ? {
                status: application.status,
                otherDetails: application.otherDetails,
                adminNote: application.adminNote,
                reviewedAt: application.reviewedAt,
              }
            : null,
        };
      });

    res.json({
      traineeName: trainee.nameEnglish || "",
      registrationNumber: trainee.registrationNumber || "",
      traineeRollNumber: trainee.traineeRollNumber || "",
      forms,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/user/exams/:id/registration", async (req, res) => {
  try {
    if (typeof req.body.otherDetails !== "string" && req.body.otherDetails !== undefined) {
      return res.status(400).json({ message: "Other details must be text" });
    }
    const otherDetails = (req.body.otherDetails || "").trim();
    if (otherDetails.length > 2000) {
      return res.status(400).json({ message: "Other details cannot exceed 2000 characters" });
    }

    const trainee = await BioData.findById(req.user.userId).select(
      "nameEnglish registrationNumber status classId",
    );
    if (!trainee || trainee.status !== "verified") {
      return res.status(403).json({ message: "Only verified trainees can register" });
    }
    if (!trainee.registrationNumber) {
      return res.status(400).json({
        message:
          "Your trainee profile has no registration number. Please contact an administrator before applying.",
      });
    }
    if (!otherDetails) {
      return res.status(400).json({ message: "Other details are required" });
    }
    if (!trainee.classId) {
      return res.status(403).json({ message: "Your account has no assigned class" });
    }

    const now = new Date();
    const exam = await Exam.findOne({
      _id: req.params.id,
      classId: trainee.classId,
      isActive: true,
      registrationRequired: true,
    }).populate("courseId", "name classIds");
    if (!exam || !courseHasClass(exam.courseId, trainee.classId)) {
      return res.status(404).json({ message: "Registration form not found for your class" });
    }
    if (!isRegistrationWindowOpen(exam, now)) {
      return res.status(400).json({ message: "The exam registration window is closed" });
    }

    const existingResult = await ExamResult.findOne({
      userId: req.user.userId,
      examId: exam._id,
    });
    if (existingResult) {
      return res.status(409).json({
        message: "An exam attempt already exists; a new registration is not allowed",
      });
    }

    const registrationData = {
      traineeName: trainee.nameEnglish || "",
      registrationNumber: trainee.registrationNumber,
      classId: trainee.classId,
      courseId: exam.courseId._id,
      courseName: exam.courseId.name,
      examType: exam.examType,
      examDate: exam.startTime,
      otherDetails,
    };

    const existingRegistration = await ExamRegistration.findOne({
      examId: exam._id,
      userId: req.user.userId,
    });
    if (existingRegistration) {
      if (existingRegistration.status !== "rejected") {
        return res.status(409).json({
          message: "You have already submitted this exam registration",
        });
      }

      const updated = await ExamRegistration.findOneAndUpdate(
        { _id: existingRegistration._id, status: "rejected" },
        {
          $set: {
            ...registrationData,
            otherDetails,
            status: "pending",
            adminNote: "",
            reviewedBy: "",
            reviewedAt: null,
          },
        },
        { new: true, runValidators: true },
      );
      if (!updated) {
        return res.status(409).json({
          message: "Registration changed; refresh and try again",
        });
      }
      return res.json({ message: "Registration resubmitted for review", data: updated });
    }

    const created = await ExamRegistration.create({
      examId: exam._id,
      userId: req.user.userId,
      ...registrationData,
    });
    res.status(201).json({ message: "Registration submitted for review", data: created });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({
        message: "You have already submitted this exam registration",
      });
    }
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/user/exams/:id", async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    if (!req.user.classId) {
      return res.status(403).json({ message: "Your account has no assigned class" });
    }

    const exam = await Exam.findOne({
      _id: req.params.id,
      classId: req.user.classId,
    })
      .populate("courseId", "name classIds")
      .populate("subjectId", "name")
      .populate("questionIds");

    if (!exam) return res.status(404).json({ message: "Exam not found" });
    if (!courseHasClass(exam.courseId, req.user.classId)) {
      return res.status(404).json({ message: "Exam not found" });
    }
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
    if (exam.registrationRequired && !approvedReattempt) {
      const approvedRegistration = await ExamRegistration.findOne({
        userId: req.user.userId,
        examId: exam._id,
        status: "approved",
      });
      if (!approvedRegistration) {
        return res.status(403).json({
          message: "Admin approval of your exam registration is required",
        });
      }
    }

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

router.post("/user/exams/:id/submit", async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const { answers } = req.body;
    if (!Array.isArray(answers) || answers.length === 0) {
      return res.status(400).json({ message: "Answers are required" });
    }

    if (!req.user.classId) {
      return res.status(403).json({ message: "Your account has no assigned class" });
    }

    const exam = await Exam.findOne({
      _id: req.params.id,
      classId: req.user.classId,
    })
      .populate("courseId", "classIds")
      .populate("questionIds");
    if (!exam) return res.status(404).json({ message: "Exam not found" });
    if (!courseHasClass(exam.courseId, req.user.classId)) {
      return res.status(404).json({ message: "Exam not found" });
    }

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
    if (exam.registrationRequired && !approvedReattempt) {
      const approvedRegistration = await ExamRegistration.findOne({
        userId: req.user.userId,
        examId: exam._id,
        status: "approved",
      });
      if (!approvedRegistration) {
        return res.status(403).json({
          message: "Admin approval of your exam registration is required",
        });
      }
    }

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
      .populate("userId", "nameEnglish traineeRollNumber rollNumber mobileNumber")
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .populate("examId", "title");

    res.status(201).json({
      message: "Exam submitted successfully ✅",
      data: hideAnswerKeys(populated),
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/user/exams", async (req, res) => {
  try {
    if (req.user.role !== "user")
      return res.status(403).json({ message: "Only users can access this" });

    if (!req.user.classId) return res.json([]);

    const [approvedRegistrations, approvedReattempts] = await Promise.all([
      ExamRegistration.find({
        userId: req.user.userId,
        status: "approved",
      }).select("examId"),
      ReattemptRequest.find({
        userId: req.user.userId,
        status: "approved",
        used: { $ne: true },
      }).select("examId"),
    ]);
    const registrationAccessExamIds = [
      ...new Set(
        [...approvedRegistrations, ...approvedReattempts]
          .map((item) => item.examId?.toString())
          .filter(Boolean),
      ),
    ];

    const exams = await Exam.find({
      isActive: true,
      classId: req.user.classId,
      $or: [
        { registrationRequired: { $ne: true } },
        { _id: { $in: registrationAccessExamIds } },
      ],
    })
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
      status: { $in: ["pending", "approved", "rejected"] },
    }).select("examId status used");

    // requestMap  -> the highest-priority request state for each exam
    // usedMap     -> exams whose one reattempt is already consumed
    const requestMap = {};
    const usedMap = {};
    const requestPriority = { approved: 1, pending: 2, rejected: 3 };
    requests.forEach((r) => {
      const key = r.examId.toString();
      if (r.status === "approved" && r.used) {
        usedMap[key] = true;
      } else if (
        !requestMap[key] ||
        requestPriority[r.status] > requestPriority[requestMap[key]]
      ) {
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
        examType: e.examType || "",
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

router.get("/user/results", async (req, res) => {
  try {
    if (req.user.role !== "user") {
      return res.status(403).json({ message: "Only users can access this" });
    }

    const results = await ExamResult.find({ userId: req.user.userId })
      .populate("examId", "title")
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    res.json(results.map(hideAnswerKeys));
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/user/results/:id", async (req, res) => {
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

    res.json(hideAnswerKeys(result));
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/user/dashboard/stats", async (req, res) => {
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

router.post(
  "/user/exams/:id/reattempt-request",
  async (req, res) => {
    try {
      if (req.user.role !== "user")
        return res.status(403).json({ message: "Users only" });

      const { reason } = req.body;
      if (!reason || !reason.trim())
        return res.status(400).json({ message: "Reason is required" });

      const examId = req.params.id;
      if (!req.user.classId) {
        return res.status(403).json({ message: "Your account has no assigned class" });
      }

      const exam = await Exam.findOne({
        _id: examId,
        classId: req.user.classId,
      }).populate("courseId", "classIds");
      if (!exam || !courseHasClass(exam.courseId, req.user.classId)) {
        return res.status(404).json({ message: "Exam not found" });
      }

      // Check user has attempted
      const existingResult = await ExamResult.findOne({
        userId: req.user.userId,
        examId,
      });
      if (!existingResult)
        return res
          .status(400)
          .json({ message: "You have not attempted this exam" });

      // A request is final for this user and exam, including rejected requests.
      const previousRequests = await ReattemptRequest.find({
        userId: req.user.userId,
        examId,
      })
        .select("status used")
        .sort({ createdAt: 1 });

      if (previousRequests.length > 0) {
        if (previousRequests.some((request) => request.status === "pending")) {
          return res
            .status(400)
            .json({ message: "Your request is already pending" });
        }
        if (
          previousRequests.some(
            (request) => request.status === "approved" && request.used,
          )
        ) {
          return res.status(400).json({
            message: "You have already used your one reattempt for this exam",
          });
        }
        if (previousRequests.some((request) => request.status === "approved")) {
          return res.status(400).json({
            message: "Your reattempt is already approved. You can start it now.",
          });
        }
        return res.status(400).json({
          message:
            "Your reattempt request was rejected. You cannot request another reattempt for this exam.",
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

router.get("/user/reattempt-requests", async (req, res) => {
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

module.exports = router;
