process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const Course = require("../models/Course");
const Exam = require("../models/Exam");
const ExamRegistration = require("../models/ExamRegistration");
const TrainingClass = require("../models/TrainingClass");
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

const tokenFor = (role) =>
  jwt.sign({ userId: "admin-id", role }, process.env.JWT_SECRET);

const resolvedQuery = (result) => {
  const query = {
    select() {
      return query;
    },
    populate() {
      return query;
    },
    sort() {
      return query;
    },
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return query;
};

const stubAdmin = () => {
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
};

test("roll list filters by class, linked course, and exact case-insensitive batch", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    classFindById: TrainingClass.findById,
    courseFindById: Course.findById,
    bioFind: BioData.find,
  };
  const classId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const courseId = "bbbbbbbbbbbbbbbbbbbbbbbb";
  let receivedFilter;
  stubAdmin();
  TrainingClass.findById = async () => ({ _id: classId, name: "Class A" });
  Course.findById = async () => ({
    _id: courseId,
    name: "Course A",
    classIds: [classId],
  });
  BioData.find = (filter) => {
    receivedFilter = filter;
    return resolvedQuery([
      {
        traineeRollNumber: "000012",
        rollNumber: "PF-012",
        registrationNumber: "RPSF-2026-0012",
        enrollmentNumber: "RPSF-ENR-2026-0001",
        nameEnglish: "Trainee One",
        rank: "Constable",
        battalion: "2BN/RPSF",
        employeeNumber: "EMP-12",
        mobileNumber: "1234567890",
        classId: { name: "Class A" },
        enrollmentCourseId: { name: "Course A" },
        enrollmentBatch: "Batch 1",
      },
      {
        nameEnglish: "Legacy Trainee",
        classId: { name: "Class A" },
      },
    ]);
  };
  t.after(() => {
    Admin.findById = originals.adminFindById;
    TrainingClass.findById = originals.classFindById;
    Course.findById = originals.courseFindById;
    BioData.find = originals.bioFind;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/admin/roll-list?classId=${classId}&courseId=${courseId}&batch=batch%201`,
    { headers: { authorization: `Bearer ${tokenFor("admin")}` } },
  );
  const trainees = await response.json();

  assert.equal(response.status, 200);
  assert.equal(receivedFilter.status, "verified");
  assert.equal(receivedFilter.classId, classId);
  assert.equal(receivedFilter.$or[0].enrollmentCourseId, courseId);
  assert.equal(receivedFilter.$or[1].enrollmentCourseId, null);
  assert.equal(receivedFilter.enrollmentBatch.test("Batch 1"), true);
  assert.equal(trainees.length, 2);
  assert.equal(trainees[0].traineeRollNumber, "000012");
  assert.equal(trainees[0].rollNumber, "PF-012");
  assert.equal(trainees[0].registrationNumber, "RPSF-2026-0012");
  assert.equal(trainees[0].enrollmentNumber, "RPSF-ENR-2026-0001");
  assert.equal(trainees[0].className, "Class A");
  assert.equal(trainees[0].courseName, "Course A");
  assert.equal(trainees[1].enrollmentNumber, "");
  assert.equal(trainees[1].courseName, "");
  assert.equal(trainees[1].enrollmentBatch, "");
});

test("exam roll list contains approved verified trainees only and tolerates legacy fields", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    courseFindById: Course.findById,
    examFindById: Exam.findById,
    registrationFind: ExamRegistration.find,
    bioFind: BioData.find,
  };
  const examId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const classId = "bbbbbbbbbbbbbbbbbbbbbbbb";
  const courseId = "cccccccccccccccccccccccc";
  let registrationFilter;
  let traineeFilter;
  stubAdmin();
  Exam.findById = async () => ({ _id: examId, classId, courseId });
  Course.findById = async () => ({
    _id: courseId,
    name: "Final Course",
    classIds: [classId],
  });
  ExamRegistration.find = (filter) => {
    registrationFilter = filter;
    return resolvedQuery([{ userId: "approved-user-id" }]);
  };
  BioData.find = (filter) => {
    traineeFilter = filter;
    return resolvedQuery([
      {
        nameEnglish: "Legacy Trainee",
        classId: { name: "Class B" },
        enrollmentCourseId: null,
        enrollmentBatch: "",
      },
    ]);
  };
  t.after(() => {
    Admin.findById = originals.adminFindById;
    Course.findById = originals.courseFindById;
    Exam.findById = originals.examFindById;
    ExamRegistration.find = originals.registrationFind;
    BioData.find = originals.bioFind;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/admin/roll-list?examId=${examId}`, {
    headers: { authorization: `Bearer ${tokenFor("admin")}` },
  });
  const trainees = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(registrationFilter, {
    examId,
    classId,
    courseId,
    status: "approved",
  });
  assert.equal(traineeFilter.status, "verified");
  assert.equal(traineeFilter.classId, classId);
  assert.deepEqual(traineeFilter._id.$in, ["approved-user-id"]);
  assert.equal(trainees[0].enrollmentNumber, "");
  assert.equal(trainees[0].traineeRollNumber, "");
  assert.equal(trainees[0].courseName, "Final Course");
  assert.equal(trainees[0].enrollmentBatch, "");
});

test("roll list rejects a course that is not assigned to the selected class", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    classFindById: TrainingClass.findById,
    courseFindById: Course.findById,
  };
  stubAdmin();
  TrainingClass.findById = async () => ({
    _id: "aaaaaaaaaaaaaaaaaaaaaaaa",
    name: "Class A",
  });
  Course.findById = async () => ({
    _id: "bbbbbbbbbbbbbbbbbbbbbbbb",
    name: "Course B",
    classIds: ["cccccccccccccccccccccccc"],
  });
  t.after(() => {
    Admin.findById = originals.adminFindById;
    TrainingClass.findById = originals.classFindById;
    Course.findById = originals.courseFindById;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/admin/roll-list?classId=aaaaaaaaaaaaaaaaaaaaaaaa&courseId=bbbbbbbbbbbbbbbbbbbbbbbb`,
    { headers: { authorization: `Bearer ${tokenFor("admin")}` } },
  );
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.message, /not assigned to the selected class/i);
});

test("roll list endpoint remains admin-only", async (t) => {
  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/admin/roll-list`, {
    headers: { authorization: `Bearer ${tokenFor("user")}` },
  });
  assert.equal(response.status, 403);
});
