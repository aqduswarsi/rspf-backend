const mongoose = require("mongoose");

const trainingClassSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

module.exports = mongoose.model("TrainingClass", trainingClassSchema);
