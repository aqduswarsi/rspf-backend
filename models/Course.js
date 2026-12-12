const mongoose = require("mongoose");

const courseSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    classIds: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "TrainingClass",
        },
      ],
      default: [],
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Course", courseSchema);
