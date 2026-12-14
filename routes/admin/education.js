const express = require("express");
const Course = require("../../models/Course");
const Subject = require("../../models/Subject");
const Question = require("../../models/Question");
const ExamResult = require("../../models/ExamResult");
const Exam = require("../../models/Exam");
const TrainingClass = require("../../models/TrainingClass");
const { validateClassId } = require("../../utils/trainingClassValidation");

const router = express.Router();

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
        "nameEnglish rollNumber mobileNumber presentAddress category",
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
        "nameEnglish rollNumber mobileNumber presentAddress category",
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
        "nameEnglish rollNumber mobileNumber presentAddress category",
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
    if (new Date(startTime) >= new Date(endTime)) {
      return res
        .status(400)
        .json({ message: "End time must be after Start time" });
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
      courseId,
      classId: classResult.classId,
      subjectId,
      duration: duration || 30,
      passPercentage: passPercentage || 50,
      questionIds: Array.isArray(questionIds) ? questionIds : [],
      startTime: new Date(startTime), // 👈 NEW
      endTime: new Date(endTime), // 👈 NEW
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

    // 👇 NEW: Validate when both values are provided
    if (startTime && endTime && new Date(startTime) >= new Date(endTime)) {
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

module.exports = router;
