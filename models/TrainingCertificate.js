const mongoose = require("mongoose");
const { certificateNumbering } = require("../utils/certificateNumbers");

const trainingCertificateSchema = new mongoose.Schema(
  {
    traineeName: { type: String, required: true, trim: true },
    unit: { type: String, default: "" },
    mode: { type: String, default: "" }, // ← YE NAYI LINE
    trainingCourse: { type: String, required: true },
    grade: { type: String, default: "" },
    batch: { type: String, default: "" },
    fromDate: { type: String, default: "" },
    toDate: { type: String, default: "" },
    place: { type: String, default: "RPSF/TC/GKP" },
    dateOfIssue: { type: String, default: "" },

    // Watermark
    watermark: { type: String, default: "" },

    // 3 Signatures
    signatures: [
      {
        image: { type: String, default: "" },
        officerName: { type: String, default: "" },
        rank: { type: String, default: "" },
      },
    ],

    createdBy: { type: String, default: "admin" },
  },
  { timestamps: true },
);

trainingCertificateSchema.plugin(certificateNumbering);

module.exports = mongoose.model(
  "TrainingCertificate",
  trainingCertificateSchema,
);
