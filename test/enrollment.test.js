process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const Course = require("../models/Course");
const EnrollmentSequence = require("../models/EnrollmentSequence");
const RegistrationSequence = require("../models/RegistrationSequence");
const TraineeRollSequence = require("../models/TraineeRollSequence");
const apiRoutes = require("../routes/api");
const {
  createVerifiedTrainee,
  issueCredentialsForUser,
} = require("../utils/traineeCredentials");
const { generateEnrollmentNumber } = require("../utils/traineeEnrollment");

const startServer = async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api", apiRoutes);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
};

const adminToken = () =>
  jwt.sign({ userId: "admin-id", role: "admin" }, process.env.JWT_SECRET);

test("enrollment number generator uses the documented year and sequence format", async (t) => {
  const original = EnrollmentSequence.findOneAndUpdate;
  EnrollmentSequence.findOneAndUpdate = async () => ({ sequence: 7 });
  t.after(() => {
    EnrollmentSequence.findOneAndUpdate = original;
  });

  assert.equal(
    await generateEnrollmentNumber(new Date("2025-03-10T00:00:00.000Z")),
    "RPSF-ENR-2025-0007",
  );
});

test("verification assigns enrollment number without replacing existing profile identifiers", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    bioFindOneAndUpdate: BioData.findOneAndUpdate,
    registrationSequence: RegistrationSequence.findOneAndUpdate,
    rollSequence: TraineeRollSequence.findOneAndUpdate,
    enrollmentSequence: EnrollmentSequence.findOneAndUpdate,
  };
  const pending = {
    panNumber: "ABCDE1234F",
    _id: "trainee-id",
    status: "unverified",
    registrationNumber: "RPSF-2024-0012",
    traineeRollNumber: "000012",
    enrollmentNumber: "",
    joiningDate: null,
    password: "",
    nameEnglish: "Trainee",
  };
  let finalUpdate;
  BioData.findById = () => ({
    select: async () => ({ ...pending }),
  });
  BioData.findOneAndUpdate = async (_filter, update) => {
    finalUpdate = update.$set;
    return { ...pending, ...update.$set };
  };
  RegistrationSequence.findOneAndUpdate = async () => ({ sequence: 13 });
  TraineeRollSequence.findOneAndUpdate = async () => ({ sequence: 13 });
  EnrollmentSequence.findOneAndUpdate = async () => ({ sequence: 13 });
  t.after(() => {
    BioData.findById = originals.bioFindById;
    BioData.findOneAndUpdate = originals.bioFindOneAndUpdate;
    RegistrationSequence.findOneAndUpdate = originals.registrationSequence;
    TraineeRollSequence.findOneAndUpdate = originals.rollSequence;
    EnrollmentSequence.findOneAndUpdate = originals.enrollmentSequence;
  });

  const result = await issueCredentialsForUser("trainee-id", {
    updates: { status: "verified" },
    expectedStatus: "unverified",
  });

  assert.equal(result.user.registrationNumber, "RPSF-2024-0012");
  assert.equal(result.user.traineeRollNumber, "000012");
  assert.equal(finalUpdate.enrollmentNumber, `RPSF-ENR-${new Date().getUTCFullYear()}-0013`);
  assert.ok(finalUpdate.joiningDate instanceof Date);
});

test("AddUser creation issues an enrollment number and a joining date", async (t) => {
  const originals = {
    bioCreate: BioData.create,
    registrationSequence: RegistrationSequence.findOneAndUpdate,
    rollSequence: TraineeRollSequence.findOneAndUpdate,
    enrollmentSequence: EnrollmentSequence.findOneAndUpdate,
  };
  let created;
  BioData.create = async (data) => {
    created = data;
    return data;
  };
  RegistrationSequence.findOneAndUpdate = async () => ({ sequence: 21 });
  TraineeRollSequence.findOneAndUpdate = async () => ({ sequence: 21 });
  EnrollmentSequence.findOneAndUpdate = async () => ({ sequence: 21 });
  t.after(() => {
    BioData.create = originals.bioCreate;
    RegistrationSequence.findOneAndUpdate = originals.registrationSequence;
    TraineeRollSequence.findOneAndUpdate = originals.rollSequence;
    EnrollmentSequence.findOneAndUpdate = originals.enrollmentSequence;
  });

  await createVerifiedTrainee({
    nameEnglish: "New Trainee",
    panNumber: "ABCDE1234F",
    status: "verified",
  });

  assert.match(created.enrollmentNumber, /^RPSF-ENR-\d{4}-0021$/);
  assert.ok(created.joiningDate instanceof Date);
});

test("enrollment assignment endpoint remains admin-only", async (t) => {
  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/users/trainee-id/assign-enrollment-number`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${jwt.sign(
          { userId: "trainee-id", role: "user" },
          process.env.JWT_SECRET,
        )}`,
      },
    },
  );
  assert.equal(response.status, 403);
});

test("admin cannot assign a course that is not linked to the trainee's class", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioFindById: BioData.findById,
    bioFindByIdAndUpdate: BioData.findByIdAndUpdate,
    courseFindById: Course.findById,
  };
  const classId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  BioData.findById = () => ({
    select: async () => ({ classId, enrollmentCourseId: null }),
  });
  let updateCalled = false;
  BioData.findByIdAndUpdate = async () => {
    updateCalled = true;
  };
  Course.findById = () => ({
    select: async () => ({
      _id: "bbbbbbbbbbbbbbbbbbbbbbbb",
      classIds: ["cccccccccccccccccccccccc"],
    }),
  });
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.findById = originals.bioFindById;
    BioData.findByIdAndUpdate = originals.bioFindByIdAndUpdate;
    Course.findById = originals.courseFindById;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/users/trainee-id`, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${adminToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ enrollmentCourseId: "bbbbbbbbbbbbbbbbbbbbbbbb" }),
  });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.message, /assigned to the trainee's class/i);
  assert.equal(updateCalled, false);
});

test("admin rejects invalid enrollment joining dates", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioFindByIdAndUpdate: BioData.findByIdAndUpdate,
  };
  let updateCalled = false;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  BioData.findByIdAndUpdate = async () => {
    updateCalled = true;
  };
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.findByIdAndUpdate = originals.bioFindByIdAndUpdate;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/users/trainee-id`, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${adminToken()}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ joiningDate: "2025-02-31" }),
  });

  assert.equal(response.status, 400);
  assert.equal(updateCalled, false);
});
