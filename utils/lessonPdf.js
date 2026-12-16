const mongoose = require("mongoose");
const multer = require("multer");
const { pipeline } = require("node:stream/promises");

const MAX_BYTES = 25 * 1024 * 1024;
// Multer emits LIMIT_FILE_SIZE at the limit, so allow the last valid byte.
const parse = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES + 1, files: 1, fields: 5, fieldSize: 5 * 1024 * 1024 },
}).single("pdf");

function uploadLessonPdf(req, res, next) {
  parse(req, res, (error) => {
    if (error?.code === "LIMIT_FILE_SIZE" || req.file?.size > MAX_BYTES)
      return res.status(413).json({ message: "Maximum PDF size is 25 MB" });
    if (error) return res.status(400).json({ message: "Invalid lesson upload" });
    if (req.file && (req.file.mimetype !== "application/pdf" ||
        req.file.buffer.toString("latin1", 0, 5) !== "%PDF-")) {
      return res.status(400).json({ message: "Only PDF files are allowed" });
    }
    next();
  });
}

function bucket() {
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "lessonPdfs" });
}

async function removePdf(id) {
  if (!id) return;
  try {
    await bucket().delete(id);
  } catch (error) {
    console.error("Could not remove lesson PDF", id, error.message);
  }
}

// Only keep a newly uploaded file if the lesson write succeeds.
async function saveWithPdf(file, save) {
  if (!file) return save({});
  const stream = bucket().openUploadStream("lesson.pdf");
  try {
    await pipeline([file.buffer], stream);
    const lesson = await save({ pdfFileId: stream.id, pdfUrl: "" });
    if (!lesson) await removePdf(stream.id);
    return lesson;
  } catch (error) {
    await removePdf(stream.id);
    throw error;
  }
}

module.exports = { uploadLessonPdf, saveWithPdf, removePdf, bucket };
