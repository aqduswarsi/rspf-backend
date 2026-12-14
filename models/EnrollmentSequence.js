const mongoose = require("mongoose");

const enrollmentSequenceSchema = new mongoose.Schema(
  {
    _id: { type: Number, required: true },
    sequence: { type: Number, required: true, default: 0 },
  },
  { timestamps: true },
);

module.exports = mongoose.model("EnrollmentSequence", enrollmentSequenceSchema);
