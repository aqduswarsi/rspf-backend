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
const ExamResult = require("../models/ExamResult");
const ReattemptRequest = require("../models/ReattemptRequest");
const apiRoutes = require("../routes/api");
const { validateRegistrationSettings } = require("../utils/examRegistration");

const startServer = async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api", apiRoutes);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
};

const tokenFor = (userId, role) =>
  jwt.sign({ userId, role }, process.env.JWT_SECRET, { expiresIn: "1h" });

test("trainee exam page startup endpoints are served by user routes", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    reattemptFind: ReattemptRequest.find,
  };
  const trainee = {
    _id: "cccccccccccccccccccccccc",
    status: "verified",
    classId: null,
    nameEnglish: "Trainee One",
    registrationNumber: "RPSF-2026-0001",
  };
  BioData.findById = () => {
    const query = {
      populate() {
        return query;
      },
      then(resolve, reject) {
        return Promise.resolve(trainee).then(resolve, reject);
      },
    };
    return { select: () => query };
  };
  ReattemptRequest.find = () => {
    const query = {
      populate() {
        return query;
      },
      sort() {
        return query;
      },
      then(resolve, reject) {
        return Promise.resolve([]).then(resolve, reject);
      },
    };
    return query;
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    ReattemptRequest.find = originals.reattemptFind;
  });

  const baseUrl = await startServer(t);
  const headers = {
    authorization: `Bearer ${tokenFor(trainee._id, "user")}`,
  };
  const endpoints = [
    "/api/user/exams",
    "/api/user/reattempt-requests",
    "/api/user/profile",
    "/api/user/exam-registrations",
  ];

  for (const endpoint of endpoints) {
    const response = await fetch(`${baseUrl}${endpoint}`, { headers });
    const body = await response.json();
    assert.equal(
      response.status,
      200,
      `${endpoint} returned ${response.status}: ${body.message || ""}`,
    );
    assert.notEqual(body.message, "Admin access only");
  }
});

const queryWithValue = (value) => {
  const query = {
    populate() {
      return query;
    },
    then(resolve, reject) {
      return Promise.resolve(value).then(resolve, reject);
    },
  };
  return query;
};

test("exam registration defaults preserve old exams without a per-exam roll number", () => {
  assert.equal(Exam.schema.path("registrationRequired").defaultValue, false);
  assert.deepEqual(Exam.schema.path("examType").enumValues, [
    "Weekly",
    "Final",
    "Supplementary",
  ]);
  assert.notEqual(Exam.schema.path("examType").isRequired, true);
  assert.equal(ExamRegistration.schema.path("rollNumber"), undefined);
  assert.equal(BioData.schema.path("rollNumber").instance, "String");
  assert.equal(BioData.schema.path("traineeRollNumber").options.unique, true);

  const examStartsAt = new Date("2027-01-20T10:00:00Z");
  assert.equal(
    validateRegistrationSettings({
      examType: "Weekly",
      registrationRequired: true,
      registrationOpenAt: new Date("2027-01-18T10:00:00Z"),
      registrationCloseAt: new Date("2027-01-19T10:00:00Z"),
      startTime: examStartsAt,
    }),
    null,
  );
  assert.match(
    validateRegistrationSettings({
      examType: "Final",
      registrationRequired: true,
      registrationOpenAt: new Date("2027-01-19T10:00:00Z"),
      registrationCloseAt: examStartsAt,
      startTime: examStartsAt,
    }),
    /close before the exam starts/,
  );
  assert.equal(
    validateRegistrationSettings({
      registrationRequired: false,
      startTime: examStartsAt,
    }),
    null,
  );
});

test("a trainee submits once and resubmits a rejected application on the same record", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    examFindOne: Exam.findOne,
    examResultFindOne: ExamResult.findOne,
    registrationFindOne: ExamRegistration.findOne,
    registrationCreate: ExamRegistration.create,
    registrationFindOneAndUpdate: ExamRegistration.findOneAndUpdate,
  };
  const classId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const examId = "bbbbbbbbbbbbbbbbbbbbbbbb";
  const trainee = {
    _id: "cccccccccccccccccccccccc",
    status: "verified",
    classId,
    nameEnglish: "Trainee One",
    registrationNumber: "RPSF-2026-0001",
  };
  const now = Date.now();
  const exam = {
    _id: examId,
    classId,
    isActive: true,
    registrationRequired: true,
    registrationOpenAt: new Date(now - 60 * 60 * 1000),
    registrationCloseAt: new Date(now + 60 * 60 * 1000),
    startTime: new Date(now + 2 * 60 * 60 * 1000),
    examType: "Weekly",
    courseId: {
      _id: "dddddddddddddddddddddddd",
      name: "Course One",
      classIds: [classId],
    },
  };
  let application = null;
  BioData.findById = () => ({ select: async () => trainee });
  Exam.findOne = (filter) => {
    assert.equal(filter.classId, classId);
    assert.equal(filter.registrationRequired, true);
    return queryWithValue(exam);
  };
  ExamResult.findOne = async () => null;
  ExamRegistration.findOne = async () => application;
  ExamRegistration.create = async (data) => {
    application = {
      _id: "eeeeeeeeeeeeeeeeeeeeeeee",
      status: "pending",
      ...data,
    };
    return application;
  };
  ExamRegistration.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter._id, application._id);
    assert.equal(filter.status, "rejected");
    application = { ...application, ...update.$set };
    return application;
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    Exam.findOne = originals.examFindOne;
    ExamResult.findOne = originals.examResultFindOne;
    ExamRegistration.findOne = originals.registrationFindOne;
    ExamRegistration.create = originals.registrationCreate;
    ExamRegistration.findOneAndUpdate =
      originals.registrationFindOneAndUpdate;
  });

  const baseUrl = await startServer(t);
  const url = `${baseUrl}/api/user/exams/${examId}/registration`;
  const headers = {
    authorization: `Bearer ${tokenFor(trainee._id, "user")}`,
    "content-type": "application/json",
  };
  const firstResponse = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ otherDetails: "Initial details" }),
  });
  const firstBody = await firstResponse.json();
  assert.equal(firstResponse.status, 201);
  assert.equal(firstBody.data.traineeName, trainee.nameEnglish);
  assert.equal(firstBody.data.registrationNumber, trainee.registrationNumber);
  assert.equal(Object.hasOwn(firstBody.data, "rollNumber"), false);
  assert.equal(firstBody.data.status, "pending");

  const duplicateResponse = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ otherDetails: "Duplicate details" }),
  });
  assert.equal(duplicateResponse.status, 409);

  application.status = "rejected";
  application.adminNote = "Please correct details";
  application.reviewedBy = "admin@example.test";
  const resubmitResponse = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ otherDetails: "Corrected details" }),
  });
  const resubmitBody = await resubmitResponse.json();

  assert.equal(resubmitResponse.status, 200);
  assert.equal(resubmitBody.data._id, firstBody.data._id);
  assert.equal(resubmitBody.data.status, "pending");
  assert.equal(resubmitBody.data.otherDetails, "Corrected details");
  assert.equal(resubmitBody.data.adminNote, "");
  assert.equal(resubmitBody.data.reviewedBy, "");
});

test("an account without a registration number cannot submit the exam form", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    examFindOne: Exam.findOne,
  };
  const trainee = {
    _id: "cccccccccccccccccccccccc",
    status: "verified",
    classId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    nameEnglish: "Trainee One",
    registrationNumber: "",
  };
  BioData.findById = () => ({ select: async () => trainee });
  Exam.findOne = () => {
    assert.fail("A missing registration number should be rejected first");
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    Exam.findOne = originals.examFindOne;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/user/exams/bbbbbbbbbbbbbbbbbbbbbbbb/registration`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokenFor(trainee._id, "user")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ otherDetails: "" }),
    },
  );
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.message, /no registration number/i);
});

test("starting or submitting a registration-enabled exam requires approval", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    examFindOne: Exam.findOne,
    resultFindOne: ExamResult.findOne,
    reattemptFindOne: ReattemptRequest.findOne,
    registrationFindOne: ExamRegistration.findOne,
  };
  const classId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const userId = "cccccccccccccccccccccccc";
  const exam = {
    _id: "bbbbbbbbbbbbbbbbbbbbbbbb",
    classId,
    isActive: true,
    registrationRequired: true,
    courseId: {
      _id: "dddddddddddddddddddddddd",
      name: "Course One",
      classIds: [classId],
    },
    questionIds: [],
  };
  BioData.findById = () => ({
    select: async () => ({
      _id: userId,
      status: "verified",
      classId,
      mobileNumber: "5551234567",
      nameEnglish: "Trainee One",
    }),
  });
  Exam.findOne = (filter) => {
    assert.equal(filter.classId, classId);
    return queryWithValue(exam);
  };
  ExamResult.findOne = async () => null;
  ReattemptRequest.findOne = async () => null;
  ExamRegistration.findOne = async () => null;
  t.after(() => {
    BioData.findById = originals.bioFindById;
    Exam.findOne = originals.examFindOne;
    ExamResult.findOne = originals.resultFindOne;
    ReattemptRequest.findOne = originals.reattemptFindOne;
    ExamRegistration.findOne = originals.registrationFindOne;
  });

  const baseUrl = await startServer(t);
  const headers = {
    authorization: `Bearer ${tokenFor(userId, "user")}`,
    "content-type": "application/json",
  };
  const startResponse = await fetch(`${baseUrl}/api/user/exams/${exam._id}`, {
    headers,
  });
  const submitResponse = await fetch(
    `${baseUrl}/api/user/exams/${exam._id}/submit`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        answers: [{ questionId: "ffffffffffffffffffffffff", userAnswer: "A" }],
      }),
    },
  );

  assert.equal(startResponse.status, 403);
  assert.equal(submitResponse.status, 403);
  assert.match((await submitResponse.json()).message, /approval/i);
});

test("an approved reattempt bypasses a new exam registration", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    examFindOne: Exam.findOne,
    resultFindOne: ExamResult.findOne,
    reattemptFindOne: ReattemptRequest.findOne,
    registrationFindOne: ExamRegistration.findOne,
  };
  const classId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const userId = "cccccccccccccccccccccccc";
  const exam = {
    _id: "bbbbbbbbbbbbbbbbbbbbbbbb",
    classId,
    isActive: true,
    registrationRequired: true,
    startTime: new Date(Date.now() - 60_000),
    endTime: new Date(Date.now() + 60_000),
    courseId: {
      _id: "dddddddddddddddddddddddd",
      name: "Course One",
      classIds: [classId],
    },
    subjectId: { name: "Subject One" },
    questionIds: [],
  };
  BioData.findById = () => ({
    select: async () => ({
      _id: userId,
      status: "verified",
      classId,
      mobileNumber: "5551234567",
      nameEnglish: "Trainee One",
    }),
  });
  Exam.findOne = () => queryWithValue(exam);
  ExamResult.findOne = async () => ({ _id: "old-result-id" });
  ReattemptRequest.findOne = async () => ({
    status: "approved",
    used: false,
  });
  ExamRegistration.findOne = async () => {
    assert.fail("An approved reattempt should not require a new registration");
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    Exam.findOne = originals.examFindOne;
    ExamResult.findOne = originals.resultFindOne;
    ReattemptRequest.findOne = originals.reattemptFindOne;
    ExamRegistration.findOne = originals.registrationFindOne;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/user/exams/${exam._id}`, {
    headers: {
      authorization: `Bearer ${tokenFor(userId, "user")}`,
    },
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.isReattempt, true);
});

test("admin approval rechecks verification and class, and refuses after an attempt", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioFindOne: BioData.findOne,
    courseFindById: Course.findById,
    examFindById: Exam.findById,
    examResultFindOne: ExamResult.findOne,
    registrationFindById: ExamRegistration.findById,
    registrationFindOneAndUpdate: ExamRegistration.findOneAndUpdate,
  };
  const classId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const userId = "cccccccccccccccccccccccc";
  const registration = {
    _id: "eeeeeeeeeeeeeeeeeeeeeeee",
    status: "pending",
    userId,
    examId: "bbbbbbbbbbbbbbbbbbbbbbbb",
  };
  const exam = {
    _id: registration.examId,
    classId,
    courseId: "dddddddddddddddddddddddd",
  };
  let candidate = null;
  let attempt = null;
  let updateCalls = 0;
  let candidateFilter;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  BioData.findOne = async (filter) => {
    candidateFilter = filter;
    return candidate;
  };
  Course.findById = async () => ({ classIds: [classId] });
  Exam.findById = async () => exam;
  ExamResult.findOne = async () => attempt;
  ExamRegistration.findById = async () => registration;
  ExamRegistration.findOneAndUpdate = async (filter, update) => {
    updateCalls += 1;
    registration.status = update.$set.status;
    registration.reviewedBy = update.$set.reviewedBy;
    return registration;
  };
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.findOne = originals.bioFindOne;
    Course.findById = originals.courseFindById;
    Exam.findById = originals.examFindById;
    ExamResult.findOne = originals.examResultFindOne;
    ExamRegistration.findById = originals.registrationFindById;
    ExamRegistration.findOneAndUpdate =
      originals.registrationFindOneAndUpdate;
  });

  const baseUrl = await startServer(t);
  const url = `${baseUrl}/api/education/exam-registrations/${registration._id}`;
  const headers = {
    authorization: `Bearer ${tokenFor("admin-id", "admin")}`,
    "content-type": "application/json",
  };

  const noLongerEligible = await fetch(url, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "approved" }),
  });
  assert.equal(noLongerEligible.status, 409);
  assert.deepEqual(candidateFilter, {
    _id: userId,
    status: "verified",
    classId,
  });
  assert.equal(updateCalls, 0);

  candidate = { _id: userId, status: "verified", classId };
  attempt = { _id: "result-id" };
  const alreadyAttempted = await fetch(url, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "approved" }),
  });
  assert.equal(alreadyAttempted.status, 409);
  assert.equal(updateCalls, 0);

  attempt = null;
  const approved = await fetch(url, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "approved" }),
  });
  assert.equal(approved.status, 200);
  assert.equal((await approved.json()).data.status, "approved");
  assert.equal(updateCalls, 1);

  registration.status = "pending";
  updateCalls = 0;
  const bulkApproved = await fetch(
    `${baseUrl}/api/education/exam-registrations/bulk-approve`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ ids: [registration._id] }),
    },
  );
  const bulkBody = await bulkApproved.json();
  assert.equal(bulkApproved.status, 200);
  assert.equal(bulkBody.approved.length, 1);
  assert.deepEqual(bulkBody.failed, []);
});
