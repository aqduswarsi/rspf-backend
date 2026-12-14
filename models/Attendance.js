const mongoose = require("mongoose");

const attendanceSchema = new mongoose.Schema(
  {
    traineeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "BioData",
      required: true,
    },
    classId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TrainingClass",
      default: null,
    },
    date: { type: Date, required: true },
    status: {
      type: String,
      enum: ["present", "absent", "leave", "half-day"],
      default: null,
    },
    leaveType: { type: String, trim: true, default: "" },
    remark: { type: String, trim: true, default: "" },
    markedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      required: true,
    },
  },
  { timestamps: true },
);

attendanceSchema.index({ traineeId: 1, date: 1 }, { unique: true });

module.exports = mongoose.model("Attendance", attendanceSchema);
