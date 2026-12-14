const mongoose = require("mongoose");

const examRegistrationSchema = new mongoose.Schema(
  {
    examId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Exam",
      required: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BioData",
      required: true,
    },
    classId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TrainingClass",
      required: true,
    },
    courseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Course",
      required: true,
    },
    traineeName: { type: String, required: true },
    registrationNumber: { type: String, required: true },
    courseName: { type: String, required: true },
    examType: {
      type: String,
      enum: ["Weekly", "Final", "Supplementary"],
      required: true,
    },
    examDate: { type: Date, required: true },
    otherDetails: { type: String, default: "", maxlength: 2000 },
    rollNumber: { type: String, trim: true, default: "" },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
    adminNote: { type: String, default: "" },
    reviewedBy: { type: String, default: "" },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

examRegistrationSchema.index({ examId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model("ExamRegistration", examRegistrationSchema);
