const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { once } = require("node:events");
const Course = require("../models/Course");
const Subject = require("../models/Subject");
const BioData = require("../models/BioData");
const { uploadLessonPdf } = require("../utils/lessonPdf");

const limit = 25 * 1024 * 1024;
function upload(size, fields = {}) {
  const bytes = Buffer.alloc(size);
  bytes.write("%PDF-1.7");
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) body.append(key, value);
  body.append("pdf", new Blob([bytes], { type: "application/pdf" }), "lesson.pdf");
  return { method: "POST", body };
}

async function listen(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test("lesson PDF accepts exactly 25 MB and rejects one extra byte", async t => {
  const app = express();
  app.post("/", uploadLessonPdf, (req, res) => res.json(req.file.size));
  const url = await listen(t, app);
  assert.equal(await (await fetch(url, upload(limit))).json(), limit);
  assert.equal((await fetch(url, upload(limit + 1))).status, 413);
});

const uri = process.env.LESSON_TEST_MONGO_URI;
test("lesson PDF storage, text edits, class access, replacement and removal", { skip: !uri }, async t => {
  process.env.JWT_SECRET = "lesson-test-secret-with-more-than-thirty-two-bytes";
  await mongoose.connect(uri, { dbName: "lesson_test_" + new mongoose.Types.ObjectId() });
  t.after(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });
  const app = express();
  app.use(express.json({ limit: "5mb" }));
  app.use(require("../routes/publicRoutes"));
  app.use(require("../routes/admin/content"));
  const url = await listen(t, app) + "/education/lessons";
  const classId = new mongoose.Types.ObjectId();
  const course = await Course.create({ name: "Test", classIds: [classId] });
  const subject = await Subject.create({ name: "Test", courseId: course.id });
  const trainee = await BioData.create({ nameEnglish: "Test", classId, status: "verified" });
  const response = await fetch(url, upload(limit, { courseId: course.id, subjectId: subject.id }));
  assert.equal(response.status, 201);
  const { data } = await response.json();
  assert.ok(data.pdfFileId);
  assert.equal(data.pdfUrl, "");
  const endpoint = url + "/" + data._id;
  const edit = body => fetch(endpoint, {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await edit({ content: "New text" })).status, 200);
  const token = jwt.sign({ role: "user", userId: trainee.id }, process.env.JWT_SECRET);
  const download = () => fetch(endpoint + "/pdf", { headers: { authorization: "Bearer " + token } });
  const pdf = await download();
  assert.equal(pdf.status, 200);
  assert.equal((await pdf.arrayBuffer()).byteLength, limit);
  await Course.updateOne({ _id: course._id }, { classIds: [] });
  assert.equal((await download()).status, 403);
  const replace = await fetch(endpoint, { ...upload(1024), method: "PUT" });
  assert.equal(replace.status, 200);
  const files = mongoose.connection.collection("lessonPdfs.files");
  assert.equal(await files.countDocuments(), 1);
  assert.equal((await files.findOne()).length, 1024);
  assert.equal((await edit({ pdfUrl: "" })).status, 200);
  assert.equal(await files.countDocuments(), 0);
});
