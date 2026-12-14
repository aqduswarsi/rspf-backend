process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const bcrypt = require("bcryptjs");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const EnrollmentSequence = require("../models/EnrollmentSequence");
const RegistrationSequence = require("../models/RegistrationSequence");
const TraineeRollSequence = require("../models/TraineeRollSequence");
const apiRoutes = require("../routes/api");
const {
  assignRegistrationNumberIfMissing,
  assignTraineeRollNumberIfMissing,
  generateRegistrationNumber,
  generateTraineeRollNumber,
  generateTemporaryPassword,
  issueCredentialsForUser,
} = require("../utils/traineeCredentials");

test("new trainee fields remain optional for existing records", () => {
  assert.notEqual(BioData.schema.path("battalion").isRequired, true);
  assert.notEqual(BioData.schema.path("employeeNumber").isRequired, true);
  assert.notEqual(BioData.schema.path("registrationNumber").isRequired, true);
  assert.notEqual(BioData.schema.path("traineeRollNumber").isRequired, true);
  assert.equal(BioData.schema.path("traineeRollNumber").options.unique, true);
  assert.equal(BioData.schema.path("traineeRollNumber").options.sparse, true);
  assert.equal(
    BioData.schema.path("traineeRollNumber").options.match.toString(),
    /^\d{6}$/.toString(),
  );
  assert.equal(BioData.schema.path("rollNumber").instance, "String");
  assert.equal(BioData.schema.path("mustChangePassword").defaultValue, false);
});

test("registration numbers use the year sequence and temporary passwords avoid look-alikes", async (t) => {
  const originalFindOneAndUpdate = RegistrationSequence.findOneAndUpdate;
  let sequence = 0;
  RegistrationSequence.findOneAndUpdate = async () => ({ sequence: ++sequence });
  t.after(() => {
    RegistrationSequence.findOneAndUpdate = originalFindOneAndUpdate;
  });

  assert.equal(
    await generateRegistrationNumber(new Date("2026-03-01T00:00:00Z")),
    "RPSF-2026-0001",
  );
  assert.equal(
    await generateRegistrationNumber(new Date("2026-03-01T00:00:00Z")),
    "RPSF-2026-0002",
  );

  const temporaryPassword = generateTemporaryPassword();
  assert.equal(temporaryPassword.length, 12);
  assert.equal(/[0O1lI]/.test(temporaryPassword), false);
});

test("trainee roll numbers use an atomic six-digit counter", async (t) => {
  const originalFindOneAndUpdate = TraineeRollSequence.findOneAndUpdate;
  const calls = [];
  let sequence = 0;
  TraineeRollSequence.findOneAndUpdate = async (...args) => {
    calls.push(args);
    return { sequence: ++sequence };
  };
  t.after(() => {
    TraineeRollSequence.findOneAndUpdate = originalFindOneAndUpdate;
  });

  assert.equal(await generateTraineeRollNumber(), "000001");
  assert.equal(await generateTraineeRollNumber(), "000002");
  assert.deepEqual(calls[0][0], { _id: "trainee-roll-number" });
  assert.deepEqual(calls[0][1], { $inc: { sequence: 1 } });
  assert.equal(calls[0][2].upsert, true);
});

test("an existing trainee roll number is returned without allocating another", async (t) => {
  const originalFindById = BioData.findById;
  const originalFindOneAndUpdate = TraineeRollSequence.findOneAndUpdate;
  let sequenceCalls = 0;
  BioData.findById = () => ({
    select: async () => ({
      status: "verified",
      traineeRollNumber: "000042",
    }),
  });
  TraineeRollSequence.findOneAndUpdate = async () => {
    sequenceCalls += 1;
    return { sequence: sequenceCalls };
  };
  t.after(() => {
    BioData.findById = originalFindById;
    TraineeRollSequence.findOneAndUpdate = originalFindOneAndUpdate;
  });

  assert.equal(
    await assignTraineeRollNumberIfMissing("trainee-id", {
      expectedStatus: "verified",
    }),
    "000042",
  );
  assert.equal(sequenceCalls, 0);
});

test("an existing registration number is never regenerated", async (t) => {
  const originalFindById = BioData.findById;
  const originalFindOneAndUpdate = RegistrationSequence.findOneAndUpdate;
  let sequenceCalls = 0;
  BioData.findById = () => ({
    select: async () => ({ registrationNumber: "RPSF-2025-0001" }),
  });
  RegistrationSequence.findOneAndUpdate = async () => {
    sequenceCalls += 1;
    return { sequence: sequenceCalls };
  };
  t.after(() => {
    BioData.findById = originalFindById;
    RegistrationSequence.findOneAndUpdate = originalFindOneAndUpdate;
  });

  assert.equal(
    await assignRegistrationNumberIfMissing("trainee-id"),
    "RPSF-2025-0001",
  );
  assert.equal(sequenceCalls, 0);
});

test("concurrent credential issuance returns only the winning temporary password", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    bioFindOneAndUpdate: BioData.findOneAndUpdate,
  };
  const currentUser = {
    _id: "trainee-id",
    status: "verified",
    registrationNumber: "RPSF-2025-0001",
    password: "previous-hash",
    nameEnglish: "Verified Trainee",
  };
  let currentHash = currentUser.password;
  BioData.findById = () => ({
    select: async () => currentUser,
  });
  BioData.findOneAndUpdate = async (filter, update) => {
    if (filter.$or[0].password !== currentHash) return null;
    currentHash = update.$set.password;
    return {
      ...currentUser,
      ...update.$set,
      toObject() {
        return { ...currentUser, ...update.$set };
      },
    };
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    BioData.findOneAndUpdate = originals.bioFindOneAndUpdate;
  });

  const results = await Promise.all([
    issueCredentialsForUser("trainee-id", { expectedStatus: "verified" }),
    issueCredentialsForUser("trainee-id", { expectedStatus: "verified" }),
  ]);
  const successfulResults = results.filter(Boolean);

  assert.equal(successfulResults.length, 1);
  assert.equal(
    await bcrypt.compare(
      successfulResults[0].credentials.temporaryPassword,
      currentHash,
    ),
    true,
  );
});

test("admin verification assigns a one-time credential pair and forces password change", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioFindById: BioData.findById,
    bioFindOneAndUpdate: BioData.findOneAndUpdate,
    sequenceFindOneAndUpdate: RegistrationSequence.findOneAndUpdate,
    rollSequenceFindOneAndUpdate: TraineeRollSequence.findOneAndUpdate,
    enrollmentSequenceFindOneAndUpdate: EnrollmentSequence.findOneAndUpdate,
  };
  const pendingUser = {
    _id: "trainee-id",
    status: "unverified",
    nameEnglish: "Pending Trainee",
  };
  let savedCredentials;
  let sequence = 0;
  let rollSequence = 0;
  let enrollmentSequence = 0;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  BioData.findById = () => ({
    select: async () => pendingUser,
  });
  BioData.findOneAndUpdate = async (filter, update) => {
    if (!update.$set.password) {
      return { registrationNumber: update.$set.registrationNumber };
    }
    assert.equal(filter.status, "unverified");
    savedCredentials = update.$set;
    return {
      ...pendingUser,
      ...update.$set,
      toObject() {
        return { ...pendingUser, ...update.$set };
      },
    };
  };
  RegistrationSequence.findOneAndUpdate = async () => ({ sequence: ++sequence });
  TraineeRollSequence.findOneAndUpdate = async () => ({
    sequence: ++rollSequence,
  });
  EnrollmentSequence.findOneAndUpdate = async () => ({
    sequence: ++enrollmentSequence,
  });
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.findById = originals.bioFindById;
    BioData.findOneAndUpdate = originals.bioFindOneAndUpdate;
    RegistrationSequence.findOneAndUpdate =
      originals.sequenceFindOneAndUpdate;
    TraineeRollSequence.findOneAndUpdate =
      originals.rollSequenceFindOneAndUpdate;
    EnrollmentSequence.findOneAndUpdate =
      originals.enrollmentSequenceFindOneAndUpdate;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/users/trainee-id/accept`, {
    method: "PATCH",
    headers: {
      authorization: `Bearer ${jwt.sign(
        { userId: "admin-id", role: "admin" },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      )}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({}),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.match(body.credentials.registrationNumber, /^RPSF-\d{4}-0001$/);
  assert.equal(body.credentials.nameEnglish, "Pending Trainee");
  assert.equal(body.credentials.temporaryPassword.length, 12);
  assert.equal(
    await bcrypt.compare(body.credentials.temporaryPassword, savedCredentials.password),
    true,
  );
  assert.equal(savedCredentials.mustChangePassword, true);
  assert.equal(savedCredentials.traineeRollNumber, "000001");
  assert.match(savedCredentials.enrollmentNumber, /^RPSF-ENR-\d{4}-0001$/);
  assert.ok(savedCredentials.joiningDate instanceof Date);
  assert.equal(body.data.traineeRollNumber, "000001");
  assert.equal(body.data.password, undefined);
});

const startServer = async (t) => {
  const app = express();
  app.use(express.json());
  app.use("/api", apiRoutes);

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  return `http://127.0.0.1:${server.address().port}`;
};

test("public registration saves and returns battalion and employee number", async (t) => {
  const originals = {
    findOne: BioData.findOne,
    create: BioData.create,
  };
  let savedData;
  BioData.findOne = async () => null;
  BioData.create = async (data) => {
    savedData = data;
    return { _id: "trainee-id", ...data };
  };
  t.after(() => {
    BioData.findOne = originals.findOne;
    BioData.create = originals.create;
  });

  const baseUrl = await startServer(t);
  const forgedRollResponse = await fetch(`${baseUrl}/api/public/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      nameEnglish: "Trainee",
      mobileNumber: "5551234567",
      declarationAccepted: true,
      traineeRollNumber: "999999",
    }),
  });
  assert.equal(forgedRollResponse.status, 400);

  const response = await fetch(`${baseUrl}/api/public/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      nameEnglish: "Trainee",
      mobileNumber: "5551234567",
      declarationAccepted: true,
      battalion: "2BN/RPSF",
      employeeNumber: "EMP-123",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(savedData.battalion, "2BN/RPSF");
  assert.equal(savedData.employeeNumber, "EMP-123");
  assert.equal(savedData.traineeRollNumber, undefined);
  assert.equal(body.data.battalion, "2BN/RPSF");
  assert.equal(body.data.employeeNumber, "EMP-123");
});

test("admin can assign a roll number only once to an existing verified trainee", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioFindById: BioData.findById,
    bioFindOneAndUpdate: BioData.findOneAndUpdate,
    rollSequenceFindOneAndUpdate: TraineeRollSequence.findOneAndUpdate,
  };
  let trainee = {
    _id: "trainee-id",
    status: "verified",
    rollNumber: "PF-OLD",
  };
  let sequence = 0;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  BioData.findById = () => ({
    select: async () => ({ ...trainee }),
  });
  BioData.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter.status, "verified");
    assert.deepEqual(filter.traineeRollNumber, { $in: [null, ""] });
    trainee = { ...trainee, ...update.$set };
    return { ...trainee };
  };
  TraineeRollSequence.findOneAndUpdate = async () => ({
    sequence: ++sequence,
  });
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.findById = originals.bioFindById;
    BioData.findOneAndUpdate = originals.bioFindOneAndUpdate;
    TraineeRollSequence.findOneAndUpdate =
      originals.rollSequenceFindOneAndUpdate;
  });

  const baseUrl = await startServer(t);
  const headers = {
    authorization: `Bearer ${jwt.sign(
      { userId: "admin-id", role: "admin" },
      process.env.JWT_SECRET,
      { expiresIn: "1h" },
    )}`,
  };
  const issueRollNumber = () =>
    fetch(`${baseUrl}/api/users/trainee-id/generate-roll-number`, {
      method: "POST",
      headers,
    });

  const firstResponse = await issueRollNumber();
  const firstBody = await firstResponse.json();
  assert.equal(firstResponse.status, 200);
  assert.equal(firstBody.data.traineeRollNumber, "000001");
  assert.equal(firstBody.data.rollNumber, "PF-OLD");

  const secondResponse = await issueRollNumber();
  const secondBody = await secondResponse.json();
  assert.equal(secondResponse.status, 200);
  assert.equal(secondBody.data.traineeRollNumber, "000001");
  assert.equal(sequence, 1);
});

test("admin-created trainee response includes battalion and employee number", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioCreate: BioData.create,
    sequenceFindOneAndUpdate: RegistrationSequence.findOneAndUpdate,
    rollSequenceFindOneAndUpdate: TraineeRollSequence.findOneAndUpdate,
    enrollmentSequenceFindOneAndUpdate: EnrollmentSequence.findOneAndUpdate,
  };
  let savedData;
  let sequence = 0;
  let rollSequence = 0;
  let enrollmentSequence = 0;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  BioData.create = async (data) => {
    savedData = data;
    return { _id: "trainee-id", ...data, toObject() { return { _id: this._id, ...data }; } };
  };
  RegistrationSequence.findOneAndUpdate = async () => ({ sequence: ++sequence });
  TraineeRollSequence.findOneAndUpdate = async () => ({
    sequence: ++rollSequence,
  });
  EnrollmentSequence.findOneAndUpdate = async () => ({
    sequence: ++enrollmentSequence,
  });
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.create = originals.bioCreate;
    RegistrationSequence.findOneAndUpdate = originals.sequenceFindOneAndUpdate;
    TraineeRollSequence.findOneAndUpdate =
      originals.rollSequenceFindOneAndUpdate;
    EnrollmentSequence.findOneAndUpdate =
      originals.enrollmentSequenceFindOneAndUpdate;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/users`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${jwt.sign(
        { userId: "admin-id", role: "admin" },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      )}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      nameEnglish: "Admin Added",
      battalion: "9BN/RPSF",
      employeeNumber: "EMP-789",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(savedData.battalion, "9BN/RPSF");
  assert.equal(savedData.employeeNumber, "EMP-789");
  assert.match(savedData.registrationNumber, /^RPSF-\d{4}-0001$/);
  assert.equal(savedData.traineeRollNumber, "000001");
  assert.match(savedData.enrollmentNumber, /^RPSF-ENR-\d{4}-0001$/);
  assert.ok(savedData.joiningDate instanceof Date);
  assert.equal(savedData.mustChangePassword, true);
  assert.equal(
    body.credentials.registrationNumber,
    savedData.registrationNumber,
  );
  assert.equal(body.credentials.temporaryPassword.length, 12);
  assert.equal(body.data.password, undefined);
  assert.equal(body.data.battalion, "9BN/RPSF");
  assert.equal(body.data.employeeNumber, "EMP-789");
  assert.equal(body.data.traineeRollNumber, "000001");

  const forgedRollResponse = await fetch(`${baseUrl}/api/users`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${jwt.sign(
        { userId: "admin-id", role: "admin" },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      )}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      nameEnglish: "Forged Roll",
      traineeRollNumber: "999999",
    }),
  });
  assert.equal(forgedRollResponse.status, 400);
});

test("admin partial update returns new fields without overwriting hidden fields", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioFindByIdAndUpdate: BioData.findByIdAndUpdate,
  };
  let updatesReceived;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  BioData.findByIdAndUpdate = async (id, updates) => {
    updatesReceived = updates;
    return {
      _id: id,
      nameEnglish: "Existing Trainee",
      presentAddress: "Existing address",
      rollNumber: "ROLL-1",
      ...updates,
    };
  };
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.findByIdAndUpdate = originals.bioFindByIdAndUpdate;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/users/trainee-id`, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${jwt.sign(
        { userId: "admin-id", role: "admin" },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      )}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      battalion: "9BN/RPSF",
      employeeNumber: "EMP-456",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(updatesReceived, {
    battalion: "9BN/RPSF",
    employeeNumber: "EMP-456",
  });
  assert.equal(body.data.battalion, "9BN/RPSF");
  assert.equal(body.data.employeeNumber, "EMP-456");
  assert.equal(body.data.presentAddress, "Existing address");
  assert.equal(body.data.rollNumber, "ROLL-1");

  const rejectedResponse = await fetch(`${baseUrl}/api/users/trainee-id`, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${jwt.sign(
        { userId: "admin-id", role: "admin" },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      )}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ traineeRollNumber: "123456" }),
  });
  assert.equal(rejectedResponse.status, 400);
});

test("trainee profile API returns the new BioData fields", async (t) => {
  const originalFindById = BioData.findById;
  const userData = {
    status: "verified",
    mobileNumber: "5551234567",
    email: "trainee@example.test",
    nameEnglish: "Trainee",
    classId: null,
    battalion: "2BN/RPSF",
    employeeNumber: "EMP-123",
    traineeRollNumber: "000123",
  };
  BioData.findById = () => {
    const query = {
      populate() {
        return query;
      },
      then(resolve, reject) {
        return Promise.resolve(userData).then(resolve, reject);
      },
    };
    return { select: () => query };
  };
  t.after(() => {
    BioData.findById = originalFindById;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/user/profile`, {
    headers: {
      authorization: `Bearer ${jwt.sign(
        { userId: "trainee-id", role: "user" },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      )}`,
    },
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.battalion, "2BN/RPSF");
  assert.equal(body.employeeNumber, "EMP-123");
  assert.equal(body.traineeRollNumber, "000123");
});

test("trainees cannot change their generated roll number through profile updates", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    bioFindByIdAndUpdate: BioData.findByIdAndUpdate,
  };
  let updatesReceived;
  const userData = {
    _id: "trainee-id",
    status: "verified",
    mobileNumber: "5551234567",
    nameEnglish: "Trainee",
    classId: null,
    traineeRollNumber: "000123",
    mustChangePassword: false,
  };
  BioData.findById = () => ({
    select: async () => userData,
  });
  BioData.findByIdAndUpdate = async (id, updates) => {
    updatesReceived = updates;
    return { ...userData, ...updates };
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    BioData.findByIdAndUpdate = originals.bioFindByIdAndUpdate;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/user/profile`, {
    method: "PUT",
    headers: {
      authorization: `Bearer ${jwt.sign(
        { userId: "trainee-id", role: "user" },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      )}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ traineeRollNumber: "999999" }),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(updatesReceived, {});
  assert.equal(body.user.traineeRollNumber, "000123");
});
