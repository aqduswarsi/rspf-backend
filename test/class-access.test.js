process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const BioData = require("../models/BioData");
const Exam = require("../models/Exam");
const apiRoutes = require("../routes/api");

const startServer = async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api", apiRoutes);

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  return `http://127.0.0.1:${server.address().port}`;
};

test("a trainee cannot open or submit an exam assigned to another class", async (t) => {
  const classAId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const classBId = "bbbbbbbbbbbbbbbbbbbbbbbb";
  const originalBioDataFindById = BioData.findById;
  const originalExamFindOne = Exam.findOne;
  const examFilters = [];

  BioData.findById = () => ({
    select: async () => ({
      status: "verified",
      classId: classAId,
      mobileNumber: "5551234567",
      email: "trainee@example.test",
      nameEnglish: "Trainee",
    }),
  });
  Exam.findOne = (filter) => {
    examFilters.push(filter);
    const query = {
      populate() {
        return query;
      },
      then(resolve, reject) {
        return Promise.resolve(null).then(resolve, reject);
      },
    };
    return query;
  };
  t.after(() => {
    BioData.findById = originalBioDataFindById;
    Exam.findOne = originalExamFindOne;
  });

  const baseUrl = await startServer(t);
  const headers = {
    authorization: `Bearer ${jwt.sign(
      { userId: "111111111111111111111111", role: "user", classId: classBId },
      process.env.JWT_SECRET,
      { expiresIn: "1h" },
    )}`,
    "content-type": "application/json",
  };

  const openResponse = await fetch(
    `${baseUrl}/api/user/exams/222222222222222222222222`,
    { headers },
  );
  assert.equal(openResponse.status, 404);

  const submitResponse = await fetch(
    `${baseUrl}/api/user/exams/222222222222222222222222/submit`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ answers: [{ questionId: "question-1" }] }),
    },
  );
  assert.equal(submitResponse.status, 404);
  assert.equal(examFilters.length, 2);
  assert.ok(examFilters.every((filter) => filter.classId === classAId));

  const unauthenticatedAdminResponse = await fetch(
    `${baseUrl}/api/education/classes`,
  );
  assert.equal(unauthenticatedAdminResponse.status, 401);

  const unauthenticatedCourseResponse = await fetch(
    `${baseUrl}/api/education/courses`,
  );
  assert.equal(unauthenticatedCourseResponse.status, 401);
});
