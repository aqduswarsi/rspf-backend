const express = require("express");
const mongoose = require("mongoose");
const path = require("path");
const fs = require("fs");
const BioData = require("../../models/BioData");
const Course = require("../../models/Course");
const Event = require("../../models/Event");
const News = require("../../models/News");
const Gallery = require("../../models/Gallery");
const GalleryFolder = require("../../models/GalleryFolder");
const SupportTicket = require("../../models/SupportTicket");
const CourseProforma = require("../../models/CourseProforma");
const Certificate = require("../../models/Certificate");
const TrainingCertificate = require("../../models/TrainingCertificate");
const { numberMissing } = require("../../utils/certificateNumbers");
const Feedback = require("../../models/Feedback");
const { computeAverage, getAdminFeedbackPayload } = require("../shared/feedback");
const { validateClassId } = require("../../utils/trainingClassValidation");
const { issueCredentialsForUser } = require("../../utils/traineeCredentials");

const { normalizePan, panError } = require("../../utils/traineePassword");
const router = express.Router();

router.get("/users/unverified", async (req, res) => {
  try {
    const data = await BioData.find({ status: "unverified" }).sort({
      createdAt: -1,
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/users/verified", async (req, res) => {
  try {
    const data = await BioData.find({ status: "verified" }).sort({
      createdAt: -1,
    });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/users/:id", async (req, res) => {
  try {
    const data = await BioData.findById(req.params.id);
    if (!data) return res.status(404).json({ message: "Not found" });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/users/:id", async (req, res) => {
  try {
    if (Object.prototype.hasOwnProperty.call(req.body, "enrollmentNumber")) {
      return res.status(400).json({
        message: "Enrollment numbers cannot be edited; use the assign action",
      });
    }

    if (
      Object.prototype.hasOwnProperty.call(req.body, "password") ||
      Object.prototype.hasOwnProperty.call(req.body, "registrationNumber") ||
      Object.prototype.hasOwnProperty.call(req.body, "traineeRollNumber") ||
      Object.prototype.hasOwnProperty.call(req.body, "mustChangePassword")
    ) {
      return res.status(400).json({
        message: "Login credentials and assigned IDs cannot be edited",
      });
    }

    const updates = { ...req.body };
    if (Object.keys(updates).some(key => key.startsWith("$") || key.includes(".") ||
        ["status", "panLogin", "verifiedBy", "verifiedAt"].includes(key))) {
      return res.status(400).json({ message: "Use the dedicated trainee status action" });
    }
    if (updates.panNumber !== undefined) {
      updates.panNumber = normalizePan(updates.panNumber);
      if (!updates.panNumber) return res.status(400).json({ message: panError });
    }
    if (updates.classId !== undefined) {
      const classResult = await validateClassId(updates.classId, true);
      if (classResult.error) {
        return res.status(400).json({ message: classResult.error });
      }
      updates.classId = classResult.classId;
    }

    if (updates.joiningDate !== undefined) {
      if (updates.joiningDate === null || updates.joiningDate === "") {
        updates.joiningDate = null;
      } else {
        const joiningDateValue = updates.joiningDate;
        if (typeof joiningDateValue !== "string") {
          return res.status(400).json({ message: "Joining date is invalid" });
        }
        const joiningDate = new Date(joiningDateValue);
        const isDateOnly =
          /^\d{4}-\d{2}-\d{2}$/.test(joiningDateValue);
        if (
          Number.isNaN(joiningDate.getTime()) ||
          (isDateOnly &&
            joiningDate.toISOString().slice(0, 10) !== joiningDateValue)
        ) {
          return res.status(400).json({ message: "Joining date is invalid" });
        }
        updates.joiningDate = joiningDate;
      }
    }

    if (updates.enrollmentBatch !== undefined) {
      if (typeof updates.enrollmentBatch !== "string") {
        return res.status(400).json({ message: "Batch must be text" });
      }
      updates.enrollmentBatch = updates.enrollmentBatch.trim();
    }

    if (updates.enrollmentCourseId === "") {
      updates.enrollmentCourseId = null;
    }

    if (
      updates.classId !== undefined ||
      updates.enrollmentCourseId !== undefined
    ) {
      const trainee = await BioData.findById(req.params.id).select(
        "classId enrollmentCourseId",
      );
      if (!trainee) return res.status(404).json({ message: "Not found" });

      const classId =
        updates.classId !== undefined ? updates.classId : trainee.classId;
      const courseId =
        updates.enrollmentCourseId !== undefined
          ? updates.enrollmentCourseId
          : trainee.enrollmentCourseId;
      if (courseId) {
        if (!mongoose.isValidObjectId(courseId)) {
          return res.status(400).json({ message: "Invalid enrollment course" });
        }
        const course = await Course.findById(courseId).select("classIds");
        if (!course) {
          return res.status(400).json({ message: "Enrollment course not found" });
        }
        const belongsToClass =
          classId &&
          (course.classIds || []).some(
            (assignedClassId) =>
              assignedClassId.toString() === classId.toString(),
          );
        if (!belongsToClass) {
          return res.status(400).json({
            message: "Enrollment course must be assigned to the trainee's class",
          });
        }
        if (updates.enrollmentCourseId !== undefined) {
          updates.enrollmentCourseId = course._id;
        }
      }
    }

    const data = await BioData.findByIdAndUpdate(req.params.id, updates, {
      new: true,
      runValidators: true,
    });
    if (!data) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Updated ✅", data });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.patch("/users/:id/accept", async (req, res) => {
  try {
    const updates = {
      status: "verified",
      verifiedBy: req.user.email,
      verifiedAt: new Date(),
    };
    if (req.body.classId !== undefined) {
      const classResult = await validateClassId(req.body.classId, true);
      if (classResult.error) {
        return res.status(400).json({ message: classResult.error });
      }
      updates.classId = classResult.classId;
    }

    const trainee = await BioData.findById(req.params.id).select(
      "classId enrollmentCourseId",
    );
    if (!trainee) return res.status(404).json({ message: "Not found" });
    const targetClassId = updates.classId ?? trainee.classId;
    if (trainee.enrollmentCourseId) {
      const course = await Course.findById(trainee.enrollmentCourseId).select(
        "classIds",
      );
      if (
        !course ||
        !targetClassId ||
        !(course.classIds || []).some(
          (classId) => classId.toString() === targetClassId.toString(),
        )
      ) {
        return res.status(400).json({
          message: "Enrollment course must be assigned to the trainee's class",
        });
      }
    }

    const result = await issueCredentialsForUser(req.params.id, {
      updates,
      expectedStatus: "unverified",
    });
    if (result?.error) return res.status(400).json({ message: result.error });
    if (!result) {
      const user = await BioData.findById(req.params.id).select("status");
      if (!user) return res.status(404).json({ message: "Not found" });
      return res.status(409).json({
        message: "Trainee is already verified or is no longer pending",
      });
    }

    const data = result.user.toObject();
    delete data.password;
    res.json({
      message: "Trainee verified.",
      data,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.patch("/users/:id/block", async (req, res) => {
  try {
    const data = await BioData.findByIdAndUpdate(
      req.params.id,
      { status: "blocked" },
      { new: true },
    );
    if (!data) return res.status(404).json({ message: "Not found" });
    res.json({ message: "User blocked", data });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/users/:id", async (req, res) => {
  try {
    await BioData.findByIdAndDelete(req.params.id);
    res.json({ message: "Deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/events/:id", async (req, res) => {
  try {
    const event = await Event.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
    });
    if (!event) return res.status(404).json({ message: "Event not found" });
    res.json({ message: "Event updated ✅", data: event });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/events/:id", async (req, res) => {
  try {
    await Event.findByIdAndDelete(req.params.id);
    res.json({ message: "Event deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/news/:id", async (req, res) => {
  try {
    const news = await News.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
    });
    if (!news) return res.status(404).json({ message: "News not found" });
    res.json({ message: "News updated ✅", data: news });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/news/:id", async (req, res) => {
  try {
    await News.findByIdAndDelete(req.params.id);
    res.json({ message: "News deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/gallery/folders/:id", async (req, res) => {
  try {
    const folder = await GalleryFolder.findOne({
      _id: req.params.id,
      deletedAt: null,
    });
    if (!folder) return res.status(404).json({ message: "Folder not found" });

    const previousName = folder.name;
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim();
      if (!name) return res.status(400).json({ message: "Folder name is required" });
      const duplicate = await GalleryFolder.findOne({
        _id: { $ne: folder._id },
        name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      });
      if (duplicate) return res.status(409).json({ message: "A folder with this name already exists" });
      folder.name = name;
    }
    if (req.body.description !== undefined) {
      folder.description = String(req.body.description).trim();
    }
    if (req.body.isPublished !== undefined) {
      folder.isPublished = Boolean(req.body.isPublished);
    }

    if (folder.name !== previousName) {
      await Gallery.updateMany({ category: previousName }, { $set: { category: folder.name } });
    }
    await folder.save();
    res.json({ message: "Folder updated", data: folder });
  } catch (err) {
    res.status(500).json({ message: "Failed to update folder", error: err.message });
  }
});

router.delete("/gallery/folders/:id", async (req, res) => {
  try {
    const folder = await GalleryFolder.findOne({
      _id: req.params.id,
      deletedAt: null,
    });
    if (!folder) return res.status(404).json({ message: "Folder not found" });
    const deletedAt = new Date();
    const result = await Gallery.updateMany(
      { category: folder.name, deletedAt: null },
      { $set: { deletedAt, deletedByFolder: folder._id } },
    );
    folder.deletedAt = deletedAt;
    await folder.save();
    res.json({
      message: "Folder and its images moved to Bin",
      deletedImages: result.modifiedCount,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to delete folder", error: err.message });
  }
});

router.patch("/gallery/folders/:id/restore", async (req, res) => {
  try {
    const folder = await GalleryFolder.findOne({
      _id: req.params.id,
      deletedAt: { $ne: null },
    });
    if (!folder) return res.status(404).json({ message: "Folder not found in Bin" });

    folder.deletedAt = null;
    await folder.save();
    const restoredImages = await Gallery.updateMany(
      { deletedByFolder: folder._id, deletedAt: { $ne: null } },
      { $set: { deletedAt: null, deletedByFolder: null } },
    );

    res.json({
      message: "Folder and its images restored",
      data: folder,
      restoredImages: restoredImages.modifiedCount,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to restore folder", error: err.message });
  }
});

router.delete("/gallery/folders/:id/permanent", async (req, res) => {
  try {
    const folder = await GalleryFolder.findOne({
      _id: req.params.id,
      deletedAt: { $ne: null },
    });
    if (!folder) {
      return res.status(404).json({ message: "Folder not found in Bin" });
    }

    const deletedImages = await Gallery.deleteMany({
      deletedByFolder: folder._id,
      deletedAt: { $ne: null },
    });
    await GalleryFolder.findOneAndDelete({
      _id: folder._id,
      deletedAt: { $ne: null },
    });

    res.json({
      message: "Folder and its photos permanently deleted",
      deletedImages: deletedImages.deletedCount,
    });
  } catch (err) {
    res.status(500).json({
      message: "Failed to permanently delete folder",
      error: err.message,
    });
  }
});

router.get("/support/tickets", async (req, res) => {
  try {
    const { status, userId } = req.query;

    const filter = {};
    if (status) filter.status = status;
    if (userId) filter.userId = userId;

    const tickets = await SupportTicket.find(filter)
      .populate("userId", "nameEnglish traineeRollNumber rollNumber mobileNumber")
      .sort({ createdAt: -1 });

    res.json(tickets);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/support/tickets/:id", async (req, res) => {
  try {
    const { answer } = req.body;

    if (!answer || !answer.trim()) {
      return res.status(400).json({ message: "Answer is required" });
    }

    const ticket = await SupportTicket.findByIdAndUpdate(
      req.params.id,
      {
        answer: answer.trim(),
        status: "answered",
        repliedBy: req.user.email || "admin",
        repliedAt: new Date(),
      },
      { new: true }
    ).populate("userId", "nameEnglish traineeRollNumber rollNumber mobileNumber");

    if (!ticket) return res.status(404).json({ message: "Ticket not found" });

    res.json({ message: "Ticket replied ✅", data: ticket });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/support/tickets/:id", async (req, res) => {
  try {
    const ticket = await SupportTicket.findByIdAndDelete(req.params.id);
    if (!ticket) return res.status(404).json({ message: "Ticket not found" });
    res.json({ message: "Ticket deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/course-proforma", async (req, res) => {
  try {
    const data = await CourseProforma.create({
      ...req.body,
      createdBy: req.user.email || "admin",
    });
    res.status(201).json({
      message: "Record created successfully",
      data,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/course-proforma", async (req, res) => {
  try {
    const records = await CourseProforma.find().sort({ createdAt: -1 });
    res.json(records);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/course-proforma/:id", async (req, res) => {
  try {
    const record = await CourseProforma.findById(req.params.id);
    if (!record) return res.status(404).json({ message: "Not found" });
    res.json(record);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/course-proforma/:id", async (req, res) => {
  try {
    const record = await CourseProforma.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );
    if (!record) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Record updated successfully", data: record });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/course-proforma/:id", async (req, res) => {
  try {
    const record = await CourseProforma.findByIdAndDelete(req.params.id);
    if (!record) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Record deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

for (const [path, Model] of [
  ["/certificates", Certificate],
  ["/training-certificates", TrainingCertificate],
]) {
  router.post(path + "/number-missing", async (req, res) => {
    try {
      res.json({ numbered: await numberMissing(Model) });
    } catch {
      res.status(500).json({ message: "Numbering interrupted. Refresh and retry remaining certificates." });
    }
  });
}

router.post("/certificates", async (req, res) => {
  try {
    const cert = await Certificate.create({
      ...req.body,
      createdBy: req.user.email || "admin",
    });
    res.status(201).json({ message: "Certificate created successfully", data: cert });
  } catch (err) {
    if (err.status === 409 || err.name === "ValidationError") {
      return res.status(err.status || 400).json({ message: err.message });
    }
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/certificates", async (req, res) => {
  try {
    const certs = await Certificate.find().sort({ createdAt: -1 });
    res.json(certs);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/certificates/:id", async (req, res) => {
  try {
    const cert = await Certificate.findById(req.params.id);
    if (!cert) return res.status(404).json({ message: "Not found" });
    res.json(cert);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/certificates/:id", async (req, res) => {
  try {
    const cert = await Certificate.findByIdAndDelete(req.params.id);
    if (!cert) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Certificate deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/training-certificates", async (req, res) => {
  try {
    const cert = await TrainingCertificate.create({
      ...req.body,
      createdBy: req.user.email || "admin",
    });
    res.status(201).json({
      message: "Training certificate created successfully",
      data: cert,
    });
  } catch (err) {
    if (err.status === 409 || err.name === "ValidationError") {
      return res.status(err.status || 400).json({ message: err.message });
    }
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/training-certificates", async (req, res) => {
  try {
    const certs = await TrainingCertificate.find().sort({ createdAt: -1 });
    res.json(certs);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/training-certificates/:id", async (req, res) => {
  try {
    const cert = await TrainingCertificate.findById(req.params.id);
    if (!cert) return res.status(404).json({ message: "Not found" });
    res.json(cert);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/training-certificates/:id", async (req, res) => {
  try {
    const cert = await TrainingCertificate.findByIdAndDelete(req.params.id);
    if (!cert) return res.status(404).json({ message: "Not found" });
    res.json({ message: "Training certificate deleted successfully" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/translate", async (req, res) => {
  try {
    const { text, target = "hi" } = req.body;

    if (typeof text !== "string" || !text.trim()) {
      return res.status(400).json({ message: "Text is required" });
    }

    // MyMemory API — free, no key
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text.trim()
    )}&langpair=en|${target}`;

    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => null);

    if (
      response.status === 429 ||
      data?.quotaFinished ||
      data?.responseStatus === 429
    ) {
      return res.status(429).json({
        message:
          "MyMemory's free translation limit has been reached. Please try again later.",
      });
    }

    if (!response.ok) {
      return res.status(502).json({
        message: "MyMemory translation service is temporarily unavailable",
        error: `HTTP ${response.status}`,
      });
    }

    if (
      data?.responseStatus !== 200 ||
      typeof data?.responseData?.translatedText !== "string" ||
      !data.responseData.translatedText.trim()
    ) {
      return res.status(502).json({
        message:
          data?.responseDetails || "MyMemory did not return a translation",
      });
    }

    res.json({ translated: data.responseData.translatedText });
  } catch (err) {
    if (err.name === "TimeoutError" || err.name === "AbortError") {
      return res.status(504).json({
        message: "Translation service timed out. Please try again.",
      });
    }
    res.status(502).json({
      message: "Could not reach MyMemory translation service",
      error: err.message,
    });
  }
});

router.post("/training-certificates/bulk", async (req, res) => {
  try {
    const { certificates, watermark, signatures } = req.body;

    if (!Array.isArray(certificates) || certificates.length === 0) {
      return res.status(400).json({ message: "Certificates array required" });
    }

    // Apply the shared watermark and signatures to all certificates
    const commonWatermark = watermark || "";
    const commonSignatures = Array.isArray(signatures) ? signatures : [];

    const created = [];
    const failed = [];

    for (let i = 0; i < certificates.length; i++) {
      const cert = certificates[i];
      try {
        if (!cert.traineeName || !cert.trainingCourse) {
          failed.push({ row: i + 1, error: "Missing trainee name or course" });
          continue;
        }

        const doc = await TrainingCertificate.create({
          ...cert,
          watermark: commonWatermark,
          signatures: commonSignatures,
          createdBy: req.user.email || "admin",
        });
        created.push(doc);
      } catch (err) {
        failed.push({ row: i + 1, error: err.message });
      }
    }

    res.status(201).json({
      message: `${created.length} certificates created${
        failed.length ? `, ${failed.length} failed` : ""
      }`,
      created: created.length,
      failed,
      data: created,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/certificates/bulk", async (req, res) => {
  try {
    const { certificates, watermark, signatures } = req.body;

    if (!Array.isArray(certificates) || certificates.length === 0) {
      return res.status(400).json({ message: "Certificates array required" });
    }

    const commonWatermark = watermark || "";
    const commonSignatures = Array.isArray(signatures) ? signatures : [];

    const created = [];
    const failed = [];

    for (let i = 0; i < certificates.length; i++) {
      const cert = certificates[i];
      try {
        const doc = await Certificate.create({
          ...cert,
          score: Number(cert.score) || 0, // 👈 Default to 0 when empty
          grade: cert.grade || "", // 👈 Default to an empty string when empty
          quizName: cert.quizName || "", // 👈 Default to an empty string when empty
          watermark: commonWatermark,
          signatures: commonSignatures,
          createdBy: req.user.email || "admin",
        });
        created.push(doc);
      } catch (err) {
        failed.push({ row: i + 1, error: err.message });
      }
    }

    res.status(201).json({
      message: `${created.length} certificates created${
        failed.length ? `, ${failed.length} failed` : ""
      }`,
      created: created.length,
      failed,
      data: created,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post(
  "/feedback",
  async (req, res) => {
    try {
      const payload = getAdminFeedbackPayload(req.body);
      const data = await Feedback.create({
        ...payload,
        averageRating: computeAverage(payload),
        createdBy: req.user.email || "admin",
      });
      res.status(201).json({ message: "Feedback submitted successfully", data });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

router.get(
  "/feedback",
  async (req, res) => {
    try {
      const data = await Feedback.find().sort({ createdAt: -1 });
      res.json(data);
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

router.get(
  "/feedback/:id",
  async (req, res) => {
    try {
      const data = await Feedback.findById(req.params.id);
      if (!data) return res.status(404).json({ message: "Not found" });
      res.json(data);
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

router.put(
  "/feedback/:id",
  async (req, res) => {
    try {
      const payload = getAdminFeedbackPayload(req.body);
      const existing = await Feedback.findById(req.params.id);
      if (!existing) return res.status(404).json({ message: "Not found" });
      const avg = computeAverage({ ...existing.toObject(), ...payload });
      const data = await Feedback.findByIdAndUpdate(
        req.params.id,
        {
          ...payload,
          averageRating: avg,
          adminReviewed: true,
          adminReviewedBy: req.user.email || "admin",
          adminReviewedAt: new Date(),
        },
        { new: true, runValidators: true }
      );
      res.json({ message: "Feedback updated", data });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

router.delete(
  "/feedback/:id",
  async (req, res) => {
    try {
      const data = await Feedback.findByIdAndDelete(req.params.id);
      if (!data) return res.status(404).json({ message: "Not found" });
      res.json({ message: "Feedback deleted" });
    } catch (err) {
      res.status(500).json({ message: "Server error", error: err.message });
    }
  }
);

// Admin: kisi trainee ke documents list dekhe
router.get(["/users/:id/documents", "/admin/users/:id/documents"], async (req, res) => {
  try {
    const user = await BioData.findById(req.params.id).select("nameEnglish documents");
    if (!user) return res.status(404).json({ message: "Trainee not found" });
    res.json({ name: user.nameEnglish, documents: user.documents || [] });
  } catch (err) {
    res.status(500).json({ message: "Failed to fetch documents" });
  }
});

// Admin: trainee ka document open/download kare
router.get(
  [
    "/users/:id/documents/:docId/file",
    "/admin/users/:id/documents/:docId/file",
  ],
  async (req, res) => {
  try {
    const user = await BioData.findById(req.params.id).select("documents");
    const doc = user?.documents?.find((d) => String(d._id) === req.params.docId);
    if (!doc) return res.status(404).json({ message: "Document not found" });

    const filePath = path.join(__dirname, "..", "..", "private_uploads", "documents", doc.fileName);
    if (!fs.existsSync(filePath)) return res.status(404).json({ message: "File missing" });

    res.setHeader("Content-Type", doc.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `inline; filename="${doc.originalName || doc.fileName}"`);
    res.sendFile(filePath);
  } catch (err) {
    res.status(500).json({ message: "Failed to open document" });
  }
  },
);

module.exports = router;
