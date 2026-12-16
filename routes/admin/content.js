const express = require("express");
const Event = require("../../models/Event");
const News = require("../../models/News");
const Gallery = require("../../models/Gallery");
const GalleryFolder = require("../../models/GalleryFolder");
const Course = require("../../models/Course");
const Exam = require("../../models/Exam");
const Subject = require("../../models/Subject");
const Lesson = require("../../models/Lesson");
const ContactDetails = require("../../models/ContactDetails");
const GuestLecture = require("../../models/GuestLecture");
const FacultyMember = require("../../models/FacultyMember");
const { validateClassIds } = require("../../utils/trainingClassValidation");

const { uploadLessonPdf, saveWithPdf, removePdf } = require("../../utils/lessonPdf");

const router = express.Router();

router.post("/events", async (req, res) => {
  try {
    const event = await Event.create(req.body);
    res.status(201).json({
      message: "Event added successfully ✅",
      data: event,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/news", async (req, res) => {
  try {
    const news = await News.create(req.body);
    res.status(201).json({
      message: "News added successfully ✅",
      data: news,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/gallery/folders", async (req, res) => {
  try {
    const categories = await Gallery.distinct("category", { deletedAt: null });
    const folderNames = [...new Set(["General", ...categories.filter(Boolean)])];
    await GalleryFolder.bulkWrite(
      folderNames.map((name) => ({
        updateOne: {
          filter: { name },
          update: { $setOnInsert: { name } },
          upsert: true,
        },
      })),
    );
    const folders = await GalleryFolder.find({ deletedAt: null }).sort({
      name: 1,
    });
    res.json(folders);
  } catch (err) {
    res.status(500).json({ message: "Failed to load gallery folders", error: err.message });
  }
});

router.post("/gallery/folders", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    if (!name) return res.status(400).json({ message: "Folder name is required" });
    const existing = await GalleryFolder.findOne({
      name: { $regex: `^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
    });
    if (existing) return res.status(409).json({ message: "A folder with this name already exists" });
    const folder = await GalleryFolder.create({
      name,
      description: String(req.body.description || "").trim(),
      isPublished: false,
    });
    res.status(201).json({ message: "Folder created", data: folder });
  } catch (err) {
    res.status(500).json({ message: "Failed to create folder", error: err.message });
  }
});

router.post("/gallery", async (req, res) => {
  try {
    const category = String(req.body.category || "General").trim();
    const folder = await GalleryFolder.findOne({
      name: category,
      deletedAt: null,
    });
    if (!folder) return res.status(400).json({ message: "Select a valid gallery folder" });
    const gallery = await Gallery.create({
      image: req.body.image,
      title: req.body.title || "",
      description: req.body.description || "",
      category: folder.name,
      isPublished: Boolean(req.body.isPublished),
    });
    res.status(201).json({
      message: "Image added to gallery ✅",
      data: gallery,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/gallery", async (req, res) => {
  try {
    const gallery = await Gallery.find({ deletedAt: null }).sort({
      createdAt: -1,
    });
    res.json(gallery);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/gallery/bin", async (req, res) => {
  try {
    const [images, folders] = await Promise.all([
      Gallery.find({
        deletedAt: { $ne: null },
      }).sort({ deletedAt: -1 }),
      GalleryFolder.find({ deletedAt: { $ne: null } }).sort({
        deletedAt: -1,
      }),
    ]);
    const foldersWithImages = folders.map((folder) => {
      const folderData =
        typeof folder.toObject === "function" ? folder.toObject() : folder;
      return {
        ...folderData,
        images: images.filter(
          (image) =>
            image.deletedByFolder &&
            String(image.deletedByFolder) === String(folder._id),
        ),
      };
    });
    res.json({
      images: images.filter((image) => !image.deletedByFolder),
      folders: foldersWithImages,
    });
  } catch (err) {
    res.status(500).json({ message: "Failed to load gallery bin", error: err.message });
  }
});

router.patch("/gallery/:id/restore", async (req, res) => {
  try {
    const image = await Gallery.findOne({
      _id: req.params.id,
      deletedAt: { $ne: null },
      deletedByFolder: null,
    });
    if (!image) return res.status(404).json({ message: "Image not found in Bin" });

    const activeFolder = await GalleryFolder.findOne({
      name: image.category,
      deletedAt: null,
    });
    if (!activeFolder) {
      return res.status(409).json({
        message: "Restore the image's folder before restoring this image",
      });
    }

    image.deletedAt = null;
    await image.save();
    res.json({ message: "Image restored", data: image });
  } catch (err) {
    res.status(500).json({ message: "Failed to restore image", error: err.message });
  }
});

router.delete("/gallery/:id/permanent", async (req, res) => {
  try {
    const image = await Gallery.findOneAndDelete({
      _id: req.params.id,
      deletedAt: { $ne: null },
      deletedByFolder: null,
    });
    if (!image) {
      return res.status(404).json({ message: "Photo not found in Bin" });
    }
    res.json({ message: "Photo permanently deleted" });
  } catch (err) {
    res.status(500).json({
      message: "Failed to permanently delete photo",
      error: err.message,
    });
  }
});

router.put("/gallery/:id", async (req, res) => {
  try {
    const updates = {};
    for (const field of ["title", "description", "isPublished"]) {
      if (req.body[field] !== undefined) updates[field] = req.body[field];
    }
    if (req.body.category !== undefined) {
      const category = String(req.body.category).trim();
      const folder = await GalleryFolder.findOne({
        name: category,
        deletedAt: null,
      });
      if (!folder) return res.status(400).json({ message: "Select a valid gallery folder" });
      updates.category = folder.name;
    }
    const gallery = await Gallery.findOneAndUpdate(
      { _id: req.params.id, deletedAt: null },
      updates,
      { new: true, runValidators: true },
    );
    if (!gallery) return res.status(404).json({ message: "Image not found" });
    res.json({ message: "Image updated ✅", data: gallery });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/gallery/:id", async (req, res) => {
  try {
    const image = await Gallery.findOneAndUpdate(
      { _id: req.params.id, deletedAt: null },
      { $set: { deletedAt: new Date(), deletedByFolder: null } },
      { new: true },
    );
    if (!image) return res.status(404).json({ message: "Image not found" });
    res.json({ message: "Image moved to Bin", data: image });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/education/courses", async (req, res) => {
  try {
    const { name } = req.body;
    const classIdsInput =
      req.body.classIds === undefined ? [] : req.body.classIds;

    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ message: "Course name is required" });
    }

    const classIdsResult = await validateClassIds(classIdsInput);
    if (classIdsResult.error) {
      return res.status(400).json({ message: classIdsResult.error });
    }

    // Duplicate check (case-insensitive)
    const existing = await Course.findOne({
      name: { $regex: `^${name.trim()}$`, $options: "i" },
    });
    if (existing) {
      return res.status(400).json({ message: "Course already exists" });
    }

    const course = await Course.create({
      name: name.trim(),
      classIds: classIdsResult.classIds,
    });
    res.status(201).json({
      message: "Course added successfully ✅",
      data: course,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/education/courses/:id", async (req, res) => {
  try {
    const { name } = req.body;
    const hasClassIds = req.body.classIds !== undefined;
    if (name !== undefined && (typeof name !== "string" || !name.trim())) {
      return res.status(400).json({ message: "Course name is required" });
    }
    if (name === undefined && !hasClassIds) {
      return res.status(400).json({ message: "No course updates provided" });
    }

    const course = await Course.findById(req.params.id);
    if (!course) return res.status(404).json({ message: "Course not found" });

    if (hasClassIds) {
      const classIdsResult = await validateClassIds(req.body.classIds);
      if (classIdsResult.error) {
        return res.status(400).json({ message: classIdsResult.error });
      }

      const nextClassIds = classIdsResult.classIds;
      const removedClassIds = (course.classIds || [])
        .map((id) => id.toString())
        .filter((id) => !nextClassIds.includes(id.toLowerCase()));
      if (removedClassIds.length > 0) {
        const examUsingRemovedClass = await Exam.exists({
          courseId: course._id,
          classId: { $in: removedClassIds },
        });
        if (examUsingRemovedClass) {
          return res.status(409).json({
            message: "A class cannot be removed while it has exams in this course",
          });
        }
      }
      course.classIds = nextClassIds;
    }

    if (name !== undefined) course.name = name.trim();
    await course.save();
    res.json({ message: "Course updated ✅", data: course });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/education/courses/:id", async (req, res) => {
  try {
    const course = await Course.findByIdAndDelete(req.params.id);
    if (!course) return res.status(404).json({ message: "Course not found" });
    res.json({ message: "Course deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/education/subjects", async (req, res) => {
  try {
    const { name, courseId } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ message: "Subject name is required" });
    }

    if (!courseId) {
      return res.status(400).json({ message: "Course is required" });
    }

    // Verify course exists
    const course = await Course.findById(courseId);
    if (!course) {
      return res.status(404).json({ message: "Course not found" });
    }

    // Duplicate check within same course
    const existing = await Subject.findOne({
      courseId,
      name: { $regex: `^${name.trim()}$`, $options: "i" },
    });
    if (existing) {
      return res
        .status(400)
        .json({ message: "Subject already exists in this course" });
    }

    const subject = await Subject.create({
      name: name.trim(),
      courseId,
    });

    // Populate course name for response
    const populated = await Subject.findById(subject._id).populate(
      "courseId",
      "name"
    );

    res.status(201).json({
      message: "Subject added successfully ✅",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/education/subjects/:id", async (req, res) => {
  try {
    const { name, courseId } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({ message: "Subject name is required" });
    }

    const updateData = { name: name.trim() };
    if (courseId) updateData.courseId = courseId;

    const subject = await Subject.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true }
    ).populate("courseId", "name");

    if (!subject) return res.status(404).json({ message: "Subject not found" });

    res.json({ message: "Subject updated ✅", data: subject });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/education/subjects/:id", async (req, res) => {
  try {
    const subject = await Subject.findByIdAndDelete(req.params.id);
    if (!subject) return res.status(404).json({ message: "Subject not found" });
    res.json({ message: "Subject deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/education/lessons", uploadLessonPdf, async (req, res) => {
  try {
    const { title, content, pdfUrl, courseId, subjectId } = req.body;

    if (!courseId) {
      return res.status(400).json({ message: "Course is required" });
    }
    if (!subjectId) {
      return res.status(400).json({ message: "Subject is required" });
    }

    // At least one field required
    if (!title?.trim() && !content?.trim() && !req.file && !pdfUrl?.trim()) {
      return res.status(400).json({
        message: "At least one of Title, Description, or PDF is required",
      });
    }

    const course = await Course.findById(courseId);
    if (!course) return res.status(404).json({ message: "Course not found" });

    const subject = await Subject.findById(subjectId);
    if (!subject) return res.status(404).json({ message: "Subject not found" });

    if (subject.courseId.toString() !== courseId.toString()) {
      return res
        .status(400)
        .json({ message: "Subject does not belong to this course" });
    }

    const lesson = await saveWithPdf(req.file, pdf => Lesson.create({
      title: (title || "").trim(),
      content: content || "",
      pdfUrl: pdfUrl || "",
      ...pdf,
      courseId,
      subjectId,
    }));

    const populated = await Lesson.findById(lesson._id)
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.status(201).json({
      message: "Lesson added successfully",
      data: populated,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/education/lessons/:id", uploadLessonPdf, async (req, res) => {
  try {
    const { title, content, pdfUrl, courseId, subjectId } = req.body;

    const updateData = {};
    if (title !== undefined) updateData.title = title.trim();
    if (content !== undefined) updateData.content = content;
    if (pdfUrl !== undefined) updateData.pdfUrl = pdfUrl;
    if (courseId !== undefined) updateData.courseId = courseId;
    if (subjectId !== undefined) updateData.subjectId = subjectId;

    const replacePdf = Boolean(req.file) || pdfUrl !== undefined;
    if (replacePdf) updateData.pdfFileId = null;
    const previous = await saveWithPdf(req.file, pdf =>
      Lesson.findByIdAndUpdate(req.params.id, { ...updateData, ...pdf }, { new: false }),
    );
    if (!previous) return res.status(404).json({ message: "Lesson not found" });
    if (replacePdf) await removePdf(previous.pdfFileId);
    const lesson = await Lesson.findById(previous._id)
      .populate("courseId", "name")
      .populate("subjectId", "name");

    res.json({ message: "Lesson updated", data: lesson });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/education/lessons/:id", async (req, res) => {
  try {
    const lesson = await Lesson.findByIdAndDelete(req.params.id);
    if (!lesson) return res.status(404).json({ message: "Lesson not found" });
    await removePdf(lesson.pdfFileId);
    res.json({ message: "Lesson deleted ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/contact/details", async (req, res) => {
  try {
    const { phone, email, address, whatsapp } = req.body;

    let contact = await ContactDetails.findOne();

    if (contact) {
      contact.phone = phone ?? contact.phone;
      contact.email = email ?? contact.email;
      contact.address = address ?? contact.address;
      contact.whatsapp = whatsapp ?? contact.whatsapp;
      await contact.save();
    } else {
      contact = await ContactDetails.create({
        phone,
        email,
        address,
        whatsapp,
      });
    }

    res.json({ message: "Contact details saved ✅", data: contact });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/guest-lectures", async (req, res) => {
  try {
    const data = await GuestLecture.create({
      ...req.body,
      createdBy: req.user.email || "admin",
    });
    res.status(201).json({ message: "Lecture added successfully ✅", data });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/guest-lectures", async (req, res) => {
  try {
    const data = await GuestLecture.find().sort({ date: -1 });
    res.json(data);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/guest-lectures/:id", async (req, res) => {
  try {
    const updated = await GuestLecture.findByIdAndUpdate(
      req.params.id,
      { ...req.body },
      { new: true, runValidators: true }
    );
    if (!updated) return res.status(404).json({ message: "Lecture not found" });
    res.json({ message: "Lecture updated successfully ✅", data: updated });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/guest-lectures/:id", async (req, res) => {
  try {
    await GuestLecture.findByIdAndDelete(req.params.id);
    res.json({ message: "Lecture deleted successfully ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.post("/faculty-members", async (req, res) => {
  try {
    const { uimNumber } = req.body;

    // Check if UIM Number is already used
    const existing = await FacultyMember.findOne({ uimNumber: uimNumber.trim() });
    if (existing) {
      return res.status(400).json({ message: "This UIM Number is already in use." });
    }

    const member = await FacultyMember.create({
      ...req.body,
      uimNumber: uimNumber.trim(),
      createdBy: req.user.email || "admin",
    });

    res.status(201).json({
      message: "Faculty member added successfully ✅",
      data: member,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.get("/faculty-members", async (req, res) => {
  try {
    const members = await FacultyMember.find().sort({ createdAt: -1 });
    res.json(members);
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.put("/faculty-members/:id", async (req, res) => {
  try {
    const { uimNumber } = req.body;

    // Agar UIM change ho raha hai to check karo ki naya wala duplicate na ho
    if (uimNumber) {
      const existing = await FacultyMember.findOne({
        uimNumber: uimNumber.trim(),
        _id: { $ne: req.params.id },
      });
      if (existing) {
        return res.status(400).json({ message: "This UIM Number is already in use by another member." });
      }
    }

    const updateData = { ...req.body };
    if (uimNumber) updateData.uimNumber = uimNumber.trim();

    const member = await FacultyMember.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    if (!member) {
      return res.status(404).json({ message: "Faculty member not found" });
    }

    res.json({
      message: "Faculty member updated successfully ✅",
      data: member,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

router.delete("/faculty-members/:id", async (req, res) => {
  try {
    const member = await FacultyMember.findByIdAndDelete(req.params.id);
    if (!member) {
      return res.status(404).json({ message: "Faculty member not found" });
    }
    res.json({ message: "Faculty member deleted successfully ✅" });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

module.exports = router;
