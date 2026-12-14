const mongoose = require("mongoose");

const traineeRollSequenceSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    sequence: { type: Number, required: true, default: 0 },
  },
  { timestamps: true },
);

module.exports = mongoose.model(
  "TraineeRollSequence",
  traineeRollSequenceSchema,
);
