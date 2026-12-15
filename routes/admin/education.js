const express = require("express");
const mongoose = require("mongoose");
const Course = require("../../models/Course");
const Subject = require("../../models/Subject");
const Question = require("../../models/Question");
const ExamResult = require("../../models/ExamResult");
const ExamRegistration = require("../../models/ExamRegistration");
const BioData = require("../../models/BioData");
const Exam = require("../../models/Exam");
const TrainingClass = require("../../models/TrainingClass");
const { validateClassId } = require("../../utils/trainingClassValidation");
const { validateRegistrationSettings } = require("../../utils/examRegistration");

const router = express.Router();

const courseHasClass = (course, classId) =>
  Boolean(
    course?.classIds?.some((id) => id.toString() === classId?.toString()),
  );
const sameId = (left, right) =>
  (left?._id || left)?.toString() === (right?._id || right)?.toString();
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const reviewExamRegistration = async (registrationId, status, reviewer, adminNote) => {
  const registration = await ExamRegistration.findById(registrationId);
  if (!registration) return { error: "Registration not found", statusCode: 404 };
  if (registration.status !== "pending") {
    return {
      error: "Only pending registrations can be reviewed. Rejected trainees must resubmit.",
      statusCode: 409,
    };
  }

  const exam = await Exam.findById(registration.examId);
  if (!exam) return { error: "The linked exam no longer exists", statusCode: 409 };

  const attempted = await ExamResult.findOne({
    userId: registration.userId,
    examId: registration.examId,
  });
  if (attempted) {
    return {
      error: "Registration approval cannot change after an exam attempt",
      statusCode: 409,
    };
  }

  if (status === "approved") {
    const [trainee, course] = await Promise.all([
      BioData.findOne({
        _id: registration.userId,
        status: "verified",
        classId: exam.classId,
      }),
      Course.findById(exam.courseId),
    ]);
    if (!trainee) {
      return {
        error: "Trainee must be verified and assigned to this exam's class",
        statusCode: 409,
      };
    }
    if (!courseHasClass(course, exam.classId)) {
      return {
        error: "The exam course is no longer assigned to its class",
        statusCode: 409,
      };
    }
  }

  const updated = await ExamRegistration.findOneAndUpdate(
    { _id: registration._id, status: "pending" },
    {
      $set: {
        status,
        adminNote: adminNote || "",
        reviewedBy: reviewer,
        reviewedAt: new Date(),
      },
    },
    { new: true, runValidators: true },
  );
  if (!updated) {
    return {
      error: "Registration was updated by another admin; refresh and retry",
      statusCode: 409,
    };
  }
  return { registration: updated };
};

router.get("/education/exam-registrations", async (req, res) => {
  try {
    const { examId, status } = req.query;
    if (status && !["pending", "approved", "rejected"].includes(status)) {
      return res.status(400).json({ message: "Invalid registration status" });
    }
    const filter = {};
    if (examId) filter.examId = examId;
    if (status) filter.status = status;

    const registrations = await ExamRegistration.find(filter)
      .populate("examId", "title examType startTime classId")
      .populate("userId", "nameEnglish registrationNumber status classId")
      .sort({ createdAt: -1 });
    res.json(registrations);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/admin/roll-list", async (req, res) => {
  try {
    const { classId, courseId, batch, examId } = req.query;
    for (const [name, value] of Object.entries({ classId, courseId, examId })) {
      if (value !== undefined && !mongoose.isValidObjectId(value)) {
        return res.status(400).json({ message: `Invalid ${name}` });
      }
    }
    if (batch !== undefined && typeof batch !== "string") {
      return res.status(400).json({ message: "Batch must be text" });
    }

    const selectedClass = classId
      ? await TrainingClass.findById(classId)
      : null;
    if (classId && !selectedClass) {
      return res.status(404).json({ message: "Class not found" });
    }

    let selectedCourse = courseId ? await Course.findById(courseId) : null;
    if (courseId && !selectedCourse) {
      return res.status(404).json({ message: "Course not found" });
    }
    if (selectedCourse && classId && !courseHasClass(selectedCourse, classId)) {
      return res.status(400).json({
        message: "Course is not assigned to the selected class",
      });
    }

    const exam = examId ? await Exam.findById(examId) : null;
    if (examId && !exam) {
      return res.status(404).json({ message: "Exam not found" });
    }

    if (exam) {
      if (classId && !sameId(classId, exam.classId)) {
        return res.status(400).json({
          message: "Exam does not belong to the selected class",
        });
      }
      if (courseId && !sameId(courseId, exam.courseId)) {
        return res.status(400).json({
          message: "Exam does not belong to the selected course",
        });
      }
      selectedCourse = await Course.findById(exam.courseId);
      if (!courseHasClass(selectedCourse, exam.classId)) {
        return res.status(409).json({
          message: "The exam course is no longer assigned to its class",
        });
      }
    }

    const traineeFilter = { status: "verified" };
    if (exam) {
      const registrations = await ExamRegistration.find({
        examId: exam._id,
        classId: exam.classId,
        courseId: exam.courseId,
        status: "approved",
      }).select("userId");
      traineeFilter.classId = exam.classId;
      traineeFilter._id = {
        $in: registrations.map((registration) => registration.userId),
      };
    } else {
      if (classId) {
        traineeFilter.classId = classId;
      } else if (courseId) {
        traineeFilter.classId = { $in: selectedCourse.classIds || [] };
      }
      if (courseId) {
        traineeFilter.$or = [
          { enrollmentCourseId: courseId },
          { enrollmentCourseId: null },
          { enrollmentCourseId: "" },
        ];
      }
    }
    if (batch?.trim()) {
      traineeFilter.enrollmentBatch = new RegExp(
        `^${escapeRegex(batch.trim())}$`,
        "i",
      );
    }

    const trainees = await BioData.find(traineeFilter)
      .select(
        "traineeRollNumber rollNumber registrationNumber enrollmentNumber nameEnglish rank battalion employeeNumber mobileNumber classId enrollmentCourseId enrollmentBatch",
      )
      .populate("classId", "name")
      .populate("enrollmentCourseId", "name")
      .sort({ nameEnglish: 1 });

    res.json(
      trainees.map((trainee) => ({
        traineeRollNumber: trainee.traineeRollNumber || "",
        rollNumber: trainee.rollNumber || "",
        registrationNumber: trainee.registrationNumber || "",
        enrollmentNumber: trainee.enrollmentNumber || "",
        nameEnglish: trainee.nameEnglish || "",
        rank: trainee.rank || "",
        battalion: trainee.battalion || "",
        employeeNumber: trainee.employeeNumber || "",
        mobileNumber: trainee.mobileNumber || "",
        className: trainee.classId?.name || "",
        courseName: exam
          ? selectedCourse?.name || ""
          : trainee.enrollmentCourseId?.name || "",
        enrollmentBatch: trainee.enrollmentBatch || "",
      })),
    );
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/education/exam-registrations/bulk-approve", async (req, res) => {
  try {
    const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids)] : [];
    if (ids.length === 0) {
      return res.status(400).json({ message: "At least one registration is required" });
    }
    if (ids.some((id) => typeof id !== "string")) {
      return res.status(400).json({ message: "Registration IDs must be strings" });
    }

    const outcomes = await Promise.all(
      ids.map(async (id) => {
        const result = await reviewExamRegistration(
          id,
          "approved",
          req.user.email || "admin",
          "",
        );
        return result.error
          ? { id, error: result.error }
          : { id, registration: result.registration };
      }),
    );
    const approved = outcomes.filter((outcome) => outcome.registration);
    const failed = outcomes
      .filter((outcome) => outcome.error)
      .map(({ id, error }) => ({ id, error }));
    res.json({ approved, failed });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.patch("/education/exam-registrations/:id", async (req, res) => {
  try {
    const { status, adminNote } = req.body;
    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({ message: "Status must be approved or rejected" });
    }
    if (adminNote !== undefined && typeof adminNote !== "string") {
      return res.status(400).json({ message: "Admin note must be text" });
    }

    const result = await reviewExamRegistration(
      req.params.id,
      status,
      req.user.email || "admin",
      adminNote?.trim() || "",
    );
    if (result.error) {
      return res.status(result.statusCode).json({ message: result.error });
    }
    res.json({ data: result.registration });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/education/exam/questions", async (req, res) => {
  try {
    const {
      question,
      questionHindi,
      type,
      options,
      optionsHindi,
      correctAnswer,
      courseId,
      classId,
      subjectId,
    } = req.body;

    // Validation
    if (!question || !question.trim()) {
      return res.status(400).json({ message: "Question is required" });
    }

    const validTypes = ["MCQ", "Fill in the Blank", "True / False", "Written"];
    if (!type || !validTypes.includes(type)) {
      return res
        .status(400)
        .json({ message: "Valid question type is required" });
    }

    if (!courseId) {
      return res.status(400).json({ message: "Course is required" });
    }
    if (!subjectId) {
      return res.status(400).json({ message: "Subject is required" });
    }

    // Verify course exists
    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }

    // Verify subject exists and belongs to course
    const subject = await Subject.findById(subjectId);
    if (!subject) {
      return res.status(404).json({ message: "Subject not found" });
    }

    if (subject.courseId.toString() !== courseId.toString()) {
      return res
        .status(400)
        .json({ message: "Subject does not belong to this course" });
    }

    if (classId) {
      const classValidation = await validateClassId(classId);
      if (classValidation.error) {
        return res.status(400).json({ message: classValidation.error });
      }
      const isAssigned = (course.classIds || []).some(
        (id) => id.toString() === classId.toString(),
      );
      if (!isAssigned) {
        return res.status(400).json({
          message: "Class is not assigned to this course",
        });
      }
    }

    // Type-specific validation
    let finalOptions = [];
    let finalAnswer = "";

    if (type === "MCQ") {
      if (!Array.isArray(options) || options.length < 2) {
        return res
          .status(400)
          .json({ message: "MCQ requires at least 2 options" });
      }
      if (!correctAnswer || !correctAnswer.trim()) {
        return res
          .status(400)
          .json({ message: "Correct answer is required for MCQ" });
      }
      finalOptions = options;
      finalAnswer = correctAnswer.trim();
    } else if (type === "Fill in the Blank") {
      if (!correctAnswer || !correctAnswer.trim()) {
        return res.status(400).json({ message: "Correct answer is required" });
      }
      finalAnswer = correctAnswer.trim();
    } else if (type === "True / False") {
      if (!["True", "False"].includes(correctAnswer)) {
        return res
          .status(400)
          .json({ message: "Correct answer must be 'True' or 'False'" });
      }
      finalAnswer = correctAnswer;
    } else if (type === "Written") {
      finalAnswer = ""; // No correct answer for Written
    }

    const newQuestion = await Question.create({
      question: question.trim(),
      questionHindi: (questionHindi || "").trim(),
      type,
      options: finalOptions,
      optionsHindi: Array.isArray(optionsHindi) ? optionsHindi : [],
      correctAnswer: finalAnswer,
      courseId,
      classId: classId || null,
      subjectId,
    });

    const populated = await Question.findById(newQuestion._id)
      .populate("courseId", "name")
      .populate("classId", "name")
      .populate("subjectId", "name");

    res.status(201).json({
      message: "Question added successfully ✅",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/education/exam/questions/:id", async (req, res) => {
  try {
    const {
      question,
      questionHindi,
      type,
      options,
      optionsHindi,
      correctAnswer,
      courseId,
      classId,
      subjectId,
    } = req.body;

    const updateData = {};
    if (question !== undefined) updateData.question = question.trim();
    if (questionHindi !== undefined)
      updateData.questionHindi = questionHindi.trim();
    if (type !== undefined) updateData.type = type;
    if (options !== undefined) updateData.options = options;
    if (optionsHindi !== undefined) updateData.optionsHindi = optionsHindi;
    if (correctAnswer !== undefined) updateData.correctAnswer = correctAnswer;
    if (courseId !== undefined) updateData.courseId = courseId;
    if (classId !== undefined) updateData.classId = classId || null;
    if (subjectId !== undefined) updateData.subjectId = subjectId;

    if (courseId !== undefined || classId !== undefined) {
      const existing = await Question.findById(req.params.id);
      if (!existing) {
        return res.status(404).json({ message: "Question not found" });
      }
      const finalCourseId = courseId || existing.courseId;
      const finalClassId = classId !== undefined ? classId : existing.classId;
      const course = await Course.findById(finalCourseId);
      if (!course) {
        return res.status(404).json({ message: "Course not found" });
      }
      if (finalClassId) {
        const classValidation = await validateClassId(finalClassId);
        if (classValidation.error) {
          return res.status(400).json({ message: classValidation.error });
        }
        if (!(course.classIds || []).some((id) => id.toString() === finalClassId.toString())) {
          return res.status(400).json({
            message: "Class is not assigned to this course",
          });
        }
      }
    }

    const updated = await Question.findByIdAndUpdate(
      req.params.id,
      updateData,
      {
        new: true,
      },
    )
      .populate("courseId", "name")
      .populate("classId", "name")
      .populate("subjectId", "name");

    if (!updated) {
      return res.status(404).json({ message: "Question not found" });
    }

    res.json({ message: "Question updated ✅", data: updated });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/education/exam/questions/:id", async (req, res) => {
  try {
    const question = await Question.findByIdAndDelete(req.params.id);
    if (!question) {
      return res.status(404).json({ message: "Question not found" });
    }
    res.json({ message: "Question deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/education/exam/results", async (req, res) => {
  try {
    const { userId, courseId, subjectId, status, isPrinted } = req.query;

    const filter = {};
    if (userId) filter.userId = userId;
    if (courseId) filter.courseId = courseId;
    if (subjectId) filter.subjectId = subjectId;
    if (status) filter.status = status;
    if (isPrinted !== undefined) filter.isPrinted = isPrinted === "true";

    const results = await ExamResult.find(filter)
      .populate(
        "userId",
        "nameEnglish traineeRollNumber rollNumber mobileNumber presentAddress category",
      )
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    res.json(results);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/education/exam/results/:id", async (req, res) => {
  try {
    const result = await ExamResult.findById(req.params.id)
      .populate(
        "userId",
        "nameEnglish traineeRollNumber rollNumber mobileNumber presentAddress category",
      )
      .populate("courseId", "name")
      .populate("subjectId", "name");

    if (!result) return res.status(404).json({ message: "Result not found" });
    res.json(result);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/education/exam/results/:id", async (req, res) => {
  try {
    const { answers, isPrinted } = req.body;

    const result = await ExamResult.findById(req.params.id);
    if (!result) return res.status(404).json({ message: "Result not found" });

    // Update Written answers marks
    if (Array.isArray(answers)) {
      for (const updated of answers) {
        const existing = result.answers.find(
          (a) => a.questionId.toString() === updated.questionId,
        );
        if (existing && existing.type === "Written") {
          existing.marks = updated.marks || 0;
          existing.isCorrect = (updated.marks || 0) > 0;
          existing.reviewed = true;
        }
      }
    }

    // Recalculate
    const totalScore = result.answers.reduce(
      (sum, a) => sum + (a.marks || 0),
      0,
    );
    const writtenPending = result.answers.filter(
      (a) => a.type === "Written" && !a.reviewed,
    ).length;

    result.totalScore = totalScore;
    result.writtenPending = writtenPending;
    result.percentage =
      result.maxScore > 0
        ? Math.round((totalScore / result.maxScore) * 100)
        : 0;

    if (writtenPending === 0) {
      result.status = result.percentage >= 50 ? "Pass" : "Fail";
    }

    if (isPrinted !== undefined) result.isPrinted = isPrinted;

    result.reviewedBy = req.user.email || "admin";
    result.reviewedAt = new Date();

    await result.save();

    const populated = await ExamResult.findById(result._id)
      .populate(
        "userId",
        "nameEnglish traineeRollNumber rollNumber mobileNumber presentAddress category",
      )
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.json({ message: "Result updated ✅", data: populated });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/education/exam/results/:id", async (req, res) => {
  try {
    const result = await ExamResult.findByIdAndDelete(req.params.id);
    if (!result) return res.status(404).json({ message: "Result not found" });
    res.json({ message: "Result deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/education/exams", async (req, res) => {
  try {
    const {
      title,
      description,
      courseId,
      classId,
      subjectId,
      duration,
      passPercentage,
      questionIds,
      startTime,
      endTime, // 👈 NEW
      examType,
      registrationRequired,
      registrationOpenAt,
      registrationCloseAt,
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ message: "Exam title is required" });
    }
    if (!courseId) {
      return res.status(400).json({ message: "Course is required" });
    }
    if (!classId) {
      return res.status(400).json({ message: "Class is required" });
    }
    if (!subjectId) {
      return res.status(400).json({ message: "Subject is required" });
    }

    // 👇 NEW: Time validation
    if (!startTime || !endTime) {
      return res
        .status(400)
        .json({ message: "Start time and End time are required" });
    }
    if (
      Number.isNaN(new Date(startTime).getTime()) ||
      Number.isNaN(new Date(endTime).getTime()) ||
      new Date(startTime) >= new Date(endTime)
    ) {
      return res
        .status(400)
        .json({ message: "End time must be after Start time" });
    }
    if (
      registrationRequired !== undefined &&
      typeof registrationRequired !== "boolean"
    ) {
      return res.status(400).json({ message: "registrationRequired must be a boolean" });
    }
    const registrationSettingsError = validateRegistrationSettings({
      examType,
      registrationRequired: registrationRequired === true,
      registrationOpenAt,
      registrationCloseAt,
      startTime,
    });
    if (registrationSettingsError) {
      return res.status(400).json({ message: registrationSettingsError });
    }

    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });

    const classResult = await validateClassId(classId);
    if (classResult.error) {
      return res.status(400).json({ message: classResult.error });
    }
    if (
      !(course.classIds || []).some(
        (id) => id.toString() === classResult.classId.toString(),
      )
    ) {
      return res
        .status(400)
        .json({ message: "Class does not belong to this course" });
    }

    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ message: "Subject not found" });

    if (subject.courseId.toString() !== courseId.toString()) {
      return res
        .status(400)
        .json({ message: "Subject does not belong to this course" });
    }

    const exam = await Exam.create({
      title: title.trim(),
      description: description || "",
      ...(examType ? { examType } : {}),
      courseId,
      classId: classResult.classId,
      subjectId,
      duration: duration || 30,
      passPercentage: passPercentage || 50,
      questionIds: Array.isArray(questionIds) ? questionIds : [],
      startTime: new Date(startTime), // 👈 NEW
      endTime: new Date(endTime), // 👈 NEW
      registrationRequired: registrationRequired === true,
      ...(registrationOpenAt
        ? { registrationOpenAt: new Date(registrationOpenAt) }
        : {}),
      ...(registrationCloseAt
        ? { registrationCloseAt: new Date(registrationCloseAt) }
        : {}),
      createdBy: req.user.email || "admin",
    });

    const populated = await Exam.findById(exam._id)
      .populate("courseId", "name")
      .populate("classId", "name")
      .populate("subjectId", "name");

    res.status(201).json({
      message: "Exam created successfully ✅",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/education/exams", async (req, res) => {
  try {
    const { courseId, subjectId } = req.query;
    const filter = {};
    if (courseId) filter.courseId = courseId;
    if (subjectId) filter.subjectId = subjectId;

    const exams = await Exam.find(filter)
      .populate("courseId", "name")
      .populate("classId", "name")
      .populate("subjectId", "name")
      .sort({ createdAt: -1 });

    // Include the question count with each exam
    const withCount = exams.map((e) => ({
      ...e.toObject(),
      questionCount: e.questionIds?.length || 0,
    }));

    res.json(withCount);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/education/exams/:id", async (req, res) => {
  try {
    const exam = await Exam.findById(req.params.id)
      .populate("courseId", "name")
      .populate("classId", "name")
      .populate("subjectId", "name")
      .populate("questionIds");

    if (!exam) return res.status(404).json({ message: "Exam not found" });
    res.json(exam);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/education/exams/:id", async (req, res) => {
  try {
    const {
      title,
      description,
      duration,
      passPercentage,
      isActive,
      startTime,
      endTime, // 👈 NEW
      classId,
      examType,
      registrationRequired,
      registrationOpenAt,
      registrationCloseAt,
    } = req.body;

    const existingExam = await Exam.findById(req.params.id);
    if (!existingExam) {
      return res.status(404).json({ message: "Exam not found" });
    }

    const updateData = {};
    if (title !== undefined) updateData.title = title.trim();
    if (description !== undefined) updateData.description = description;
    if (duration !== undefined) updateData.duration = duration;
    if (passPercentage !== undefined)
      updateData.passPercentage = passPercentage;
    if (isActive !== undefined) updateData.isActive = isActive;
    if (startTime !== undefined) updateData.startTime = new Date(startTime); // 👈 NEW
    if (endTime !== undefined) updateData.endTime = new Date(endTime); // 👈 NEW
    if (examType !== undefined) updateData.examType = examType || null;
    if (registrationRequired !== undefined) {
      if (typeof registrationRequired !== "boolean") {
        return res.status(400).json({
          message: "registrationRequired must be a boolean",
        });
      }
      updateData.registrationRequired = registrationRequired;
    }

    const nextStartTime = startTime === undefined ? existingExam.startTime : startTime;
    const nextExamType = examType === undefined ? existingExam.examType : examType;
    const nextRegistrationRequired =
      registrationRequired === undefined
        ? existingExam.registrationRequired === true
        : registrationRequired;
    const nextRegistrationOpenAt =
      registrationOpenAt === undefined
        ? existingExam.registrationOpenAt
        : registrationOpenAt || null;
    const nextRegistrationCloseAt =
      registrationCloseAt === undefined
        ? existingExam.registrationCloseAt
        : registrationCloseAt || null;

    const registrationSettingsError = validateRegistrationSettings({
      examType: nextExamType,
      registrationRequired: nextRegistrationRequired,
      registrationOpenAt: nextRegistrationOpenAt,
      registrationCloseAt: nextRegistrationCloseAt,
      startTime: nextStartTime,
    });
    if (registrationSettingsError) {
      return res.status(400).json({ message: registrationSettingsError });
    }
    if (registrationOpenAt !== undefined) {
      updateData.registrationOpenAt = nextRegistrationOpenAt
        ? new Date(nextRegistrationOpenAt)
        : null;
    }
    if (registrationCloseAt !== undefined) {
      updateData.registrationCloseAt = nextRegistrationCloseAt
        ? new Date(nextRegistrationCloseAt)
        : null;
    }
    if (classId !== undefined) {
      const classResult = await validateClassId(classId);
      if (classResult.error) {
        return res.status(400).json({ message: classResult.error });
      }
      const course = await Course.findById(existingExam.courseId);
      if (!course) return res.status(404).json({ message: "Course not found" });
      if (
        !(course.classIds || []).some(
          (id) => id.toString() === classResult.classId.toString(),
        )
      ) {
        return res
          .status(400)
          .json({ message: "Class does not belong to this course" });
      }
      updateData.classId = classResult.classId;
    }

    const nextEndTime = endTime === undefined ? existingExam.endTime : endTime;
    if (
      Number.isNaN(new Date(nextStartTime).getTime()) ||
      Number.isNaN(new Date(nextEndTime).getTime()) ||
      new Date(nextStartTime) >= new Date(nextEndTime)
    ) {
      return res
        .status(400)
        .json({ message: "End time must be after Start time" });
    }

    const exam = await Exam.findByIdAndUpdate(req.params.id, updateData, {
      new: true,
    })
      .populate("courseId", "name")
      .populate("classId", "name")
      .populate("subjectId", "name");
    res.json({ message: "Exam updated ✅", data: exam });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/education/exams/:id", async (req, res) => {
  try {
    const exam = await Exam.findByIdAndDelete(req.params.id);
    if (!exam) return res.status(404).json({ message: "Exam not found" });
    res.json({ message: "Exam deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/education/exams/:id/questions", async (req, res) => {
  try {
    const { questionIds } = req.body;

    if (!Array.isArray(questionIds) || questionIds.length === 0) {
      return res.status(400).json({ message: "questionIds array required" });
    }

    // Find the exam
    const exam = await Exam.findById(req.params.id);
    if (!exam) return res.status(404).json({ message: "Exam not found" });

    // Check whether all questions exist
    const found = await Question.find({ _id: { $in: questionIds } });
    if (found.length !== questionIds.length) {
      return res.status(400).json({ message: "Some questions not found" });
    }

    // ⚠️ IMPORTANT: Every question must belong to the same subject as the exam
    const examSubjectId = exam.subjectId?.toString();
    const wrongSubject = found.find((q) => {
      // Allow questions with a null subject for legacy data
      if (!q.subjectId) return false;
      return q.subjectId.toString() !== examSubjectId;
    });

    if (wrongSubject) {
      return res.status(400).json({
        message:
          "❌ Only questions from the same subject can be attached to this exam.",
      });
    }

    // Attach the questions
    const updated = await Exam.findByIdAndUpdate(
      req.params.id,
      { questionIds },
      { new: true },
    )
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .populate("questionIds");

    res.json({
      message: `✅ ${questionIds.length} questions attached`,
      data: updated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

const sendClassError = (res, err) => {
  if (err.code === 11000) {
    return res.status(409).json({ message: "Ye class pehle se hai" });
  }
  res.status(400).json({ message: err.message });
};

router.get("/education/classes", async (req, res) => {
  try {
    res.json(await TrainingClass.find().sort({ name: 1 }));
  } catch (err) {
    sendClassError(res, err);
  }
});

router.post("/education/classes", async (req, res) => {
  try {
    const doc = await TrainingClass.create({ name: req.body.name });
    res.status(201).json(doc);
  } catch (err) {
    sendClassError(res, err);
  }
});

router.put("/education/classes/:id", async (req, res) => {
  try {
    const doc = await TrainingClass.findById(req.params.id);
    if (!doc) return res.status(404).json({ message: "Class nahi mili" });

    const { name, isActive } = req.body;
    if (name !== undefined) doc.name = name;
    if (isActive !== undefined) doc.isActive = isActive;

    res.json(await doc.save());
  } catch (err) {
    sendClassError(res, err);
  }
});

// ============ RESULT REPORTS ============

// 1. Merit List & Overall Result Report
router.get("/education/result-reports/merit", async (req, res) => {
  try {
    const { examId, classId, courseId } = req.query;

    const filter = {};
    if (examId) filter.examId = examId;
    if (courseId) filter.courseId = courseId;

    let results = await ExamResult.find(filter)
      .populate(
        "userId",
        "nameEnglish traineeRollNumber rollNumber registrationNumber enrollmentNumber classId",
      )
      .populate("examId", "title passPercentage")
      .populate("courseId", "name")
      .populate("subjectId", "name")
      .lean();

    // Filter by class (trainee ke classId se)
    if (classId) {
      results = results.filter(
        (r) => String(r.userId?.classId) === String(classId),
      );
    }

    // Sort by totalScore descending (merit order)
    results.sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0));

    const rows = results.map((r, idx) => ({
      rank: idx + 1,
      rollNo: r.userId?.traineeRollNumber || "—",
      enrollmentNo: r.userId?.enrollmentNumber || "—",
      registrationNo: r.userId?.registrationNumber || "—",
      name: r.userId?.nameEnglish || "—",
      exam: r.examId?.title || "—",
      course: r.courseId?.name || "—",
      subject: r.subjectId?.name || "—",
      totalScore: r.totalScore || 0,
      maxScore: r.maxScore || 0,
      percentage: r.percentage || 0,
      status: r.status || "Pending",
    }));

    res.json({ rows });
  } catch (err) {
    console.error("Merit report error:", err);
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// 2. Subject-wise Report
router.get("/education/result-reports/subject-wise", async (req, res) => {
  try {
    const { examId } = req.query;
    if (!examId) return res.status(400).json({ message: "examId is required" });
    if (!mongoose.Types.ObjectId.isValid(examId)) {
      return res.status(400).json({ message: "Invalid examId" });
    }

    const exam = await Exam.findById(examId)
      .populate("subjectId", "name")
      .populate({
        path: "questionIds",
        populate: { path: "subjectId", select: "name" },
      });
    if (!exam) return res.status(404).json({ message: "Exam not found" });

    const attempts = await ExamResult.find({ examId }).lean();
    const questions = (exam.questionIds || []).filter(Boolean);
    const questionById = new Map(
      questions.map((question) => [String(question._id), question]),
    );

    // Build subject map from exam questions
    const subjectMap = new Map();
    const getSubjectStats = (question) => {
      const subjectId = question.subjectId?._id || question.subjectId;
      const key = subjectId ? String(subjectId) : "General";
      if (!subjectMap.has(key)) {
        subjectMap.set(key, {
          subject: question.subjectId?.name || "General",
          totalQuestions: 0,
          totalMarks: 0,
          attempted: 0,
          correct: 0,
        });
      }
      return subjectMap.get(key);
    };

    questions.forEach((q) => {
      const stats = getSubjectStats(q);
      stats.totalQuestions += 1;
      stats.totalMarks += q.marks || 1;
    });

    // Aggregate from attempts (answers)
    attempts.forEach((att) => {
      (att.answers || []).forEach((ans) => {
        const q = questionById.get(String(ans.questionId));
        if (!q) return;
        const stats = getSubjectStats(q);
        stats.attempted += 1;
        if (ans.isCorrect || (ans.marks && ans.marks > 0)) {
          stats.correct += 1;
        }
      });
    });

    const rows = [...subjectMap.values()].map((s) => ({
      ...s,
      accuracy:
        s.attempted > 0
          ? Number(((s.correct / s.attempted) * 100).toFixed(2))
          : 0,
    }));

    res.json({
      examTitle: exam.title,
      subject: exam.subjectId?.name || "",
      rows,
    });
  } catch (err) {
    console.error("Subject-wise report error:", err);
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

module.exports = router;
