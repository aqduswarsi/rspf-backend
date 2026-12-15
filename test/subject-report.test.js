process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const Exam = require("../models/Exam");
const ExamResult = require("../models/ExamResult");
const apiRoutes = require("../routes/api");

const startServer = async (t) => {
  const app = express();
  app.use("/api", apiRoutes);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
};

const adminToken = jwt.sign(
  { userId: "dddddddddddddddddddddddd", role: "admin" },
  process.env.JWT_SECRET,
  { expiresIn: "1h" },
);

test("subject report handles deleted question references and groups populated subjects", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    examFindById: Exam.findById,
    resultFind: ExamResult.find,
  };
  const questionId = "eeeeeeeeeeeeeeeeeeeeeeee";
  const subjectId = "ffffffffffffffffffffffff";
  const exam = {
    title: "Hindi Exam",
    subjectId: { _id: subjectId, name: "Hindi" },
    questionIds: [
      null,
      {
        _id: questionId,
        subjectId: { _id: subjectId, name: "Hindi" },
      },
    ],
  };

  Admin.findById = () => ({
    select: () => Promise.resolve({ role: "admin", isActive: true }),
  });
  Exam.findById = () => {
    const query = { populate: () => query };
    query.then = (resolve, reject) => Promise.resolve(exam).then(resolve, reject);
    return query;
  };
  ExamResult.find = () => ({
    lean: () =>
      Promise.resolve([
        {
          answers: [
            { questionId, isCorrect: true },
            { questionId, isCorrect: false },
          ],
        },
      ]),
  });
  t.after(() => {
    Admin.findById = originals.adminFindById;
    Exam.findById = originals.examFindById;
    ExamResult.find = originals.resultFind;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/education/result-reports/subject-wise?examId=aaaaaaaaaaaaaaaaaaaaaaaa`,
    { headers: { authorization: `Bearer ${adminToken}` } },
  );
  const report = await response.json();

  assert.equal(response.status, 200);
  assert.equal(report.examTitle, "Hindi Exam");
  assert.deepEqual(report.rows, [
    {
      subject: "Hindi",
      totalQuestions: 1,
      totalMarks: 1,
      attempted: 2,
      correct: 1,
      accuracy: 50,
    },
  ]);
});

test("subject report rejects malformed exam IDs", async (t) => {
  const originalFindById = Admin.findById;
  Admin.findById = () => ({
    select: () => Promise.resolve({ role: "admin", isActive: true }),
  });
  t.after(() => {
    Admin.findById = originalFindById;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/education/result-reports/subject-wise?examId=invalid`,
    { headers: { authorization: `Bearer ${adminToken}` } },
  );

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { message: "Invalid examId" });
});
