process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const bcrypt = require("bcryptjs");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const RegistrationSequence = require("../models/RegistrationSequence");
const apiRoutes = require("../routes/api");
const {
  assignRegistrationNumberIfMissing,
  generateRegistrationNumber,
  generateTemporaryPassword,
  issueCredentialsForUser,
} = require("../utils/traineeCredentials");

test("new trainee fields remain optional for existing records", () => {
  assert.notEqual(BioData.schema.path("battalion").isRequired, true);
  assert.notEqual(BioData.schema.path("employeeNumber").isRequired, true);
  assert.notEqual(BioData.schema.path("registrationNumber").isRequired, true);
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
  };
  const pendingUser = {
    _id: "trainee-id",
    status: "unverified",
    nameEnglish: "Pending Trainee",
  };
  let savedCredentials;
  let sequence = 0;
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
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.findById = originals.bioFindById;
    BioData.findOneAndUpdate = originals.bioFindOneAndUpdate;
    RegistrationSequence.findOneAndUpdate =
      originals.sequenceFindOneAndUpdate;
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
  assert.equal(body.data.battalion, "2BN/RPSF");
  assert.equal(body.data.employeeNumber, "EMP-123");
});

test("admin-created trainee response includes battalion and employee number", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    bioCreate: BioData.create,
    sequenceFindOneAndUpdate: RegistrationSequence.findOneAndUpdate,
  };
  let savedData;
  let sequence = 0;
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
  t.after(() => {
    Admin.findById = originals.adminFindById;
    BioData.create = originals.bioCreate;
    RegistrationSequence.findOneAndUpdate = originals.sequenceFindOneAndUpdate;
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
  assert.equal(savedData.mustChangePassword, true);
  assert.equal(
    body.credentials.registrationNumber,
    savedData.registrationNumber,
  );
  assert.equal(body.credentials.temporaryPassword.length, 12);
  assert.equal(body.data.password, undefined);
  assert.equal(body.data.battalion, "9BN/RPSF");
  assert.equal(body.data.employeeNumber, "EMP-789");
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
  };
  BioData.findById = () => ({
    select: async () => userData,
  });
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
});
