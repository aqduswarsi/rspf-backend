process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const bcrypt = require("bcryptjs");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const BioData = require("../models/BioData");
const Course = require("../models/Course");
const Exam = require("../models/Exam");
const ExamRegistration = require("../models/ExamRegistration");
const ExamResult = require("../models/ExamResult");
const Question = require("../models/Question");
const ReattemptRequest = require("../models/ReattemptRequest");
const Subject = require("../models/Subject");
const apiRoutes = require("../routes/api");
const authMiddleware = require("../middleware/authMiddleware");
const { isValidPassword } = require("../utils/passwordPolicy");

const startServer = async (t, trustProxy = false) => {
  const app = express();
  if (trustProxy) app.set("trust proxy", trustProxy);
  app.use(express.json());
  app.use("/api", apiRoutes);

  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));

  return `http://127.0.0.1:${server.address().port}`;
};

const tokenFor = (userId, role) =>
  jwt.sign({ userId, role }, process.env.JWT_SECRET, { expiresIn: "1h" });

test("a rejected reattempt request prevents a second request for the same exam", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    examFindOne: Exam.findOne,
    resultFindOne: ExamResult.findOne,
    requestFind: ReattemptRequest.find,
    requestCreate: ReattemptRequest.create,
  };
  const classId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  BioData.findById = () => ({
    select: async () => ({ status: "verified", classId }),
  });
  Exam.findOne = () => {
    const query = {
      populate() {
        return query;
      },
      then(resolve, reject) {
        return Promise.resolve({
          _id: "exam-id",
          classId,
          courseId: { classIds: [classId] },
        }).then(resolve, reject);
      },
    };
    return query;
  };
  ExamResult.findOne = async () => ({ _id: "result-id" });
  ReattemptRequest.find = () => ({
    select() {
      return this;
    },
    sort: async () => [{ status: "rejected", used: false }],
  });
  ReattemptRequest.create = async () => {
    assert.fail("a rejected request must not be recreated");
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    Exam.findOne = originals.examFindOne;
    ExamResult.findOne = originals.resultFindOne;
    ReattemptRequest.find = originals.requestFind;
    ReattemptRequest.create = originals.requestCreate;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/user/exams/exam-id/reattempt-request`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokenFor("user-id", "user")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ reason: "Please allow one more attempt" }),
    },
  );
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.match(body.message, /rejected.*cannot request another/i);
});

test("the exam list retains rejected reattempt status", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    examFind: Exam.find,
    examRegistrationFind: ExamRegistration.find,
    resultFind: ExamResult.find,
    requestFind: ReattemptRequest.find,
  };
  BioData.findById = () => ({
    select: async () => ({
      status: "verified",
      classId: "aaaaaaaaaaaaaaaaaaaaaaaa",
    }),
  });
  Exam.find = () => ({
    populate() {
      return this;
    },
    sort: async () => [
      {
        _id: "exam-id",
        startTime: new Date(Date.now() - 60_000),
        endTime: new Date(Date.now() + 60_000),
        questionIds: [],
      },
    ],
  });
  ExamResult.find = () => ({
    select: async () => [{ examId: "exam-id" }],
  });
  ExamRegistration.find = () => ({
    select: async () => [],
  });
  ReattemptRequest.find = () => ({
    select: async () => [
      { examId: "exam-id", status: "approved", used: false },
      { examId: "exam-id", status: "rejected", used: false },
    ],
  });
  t.after(() => {
    BioData.findById = originals.bioFindById;
    Exam.find = originals.examFind;
    ExamRegistration.find = originals.examRegistrationFind;
    ExamResult.find = originals.resultFind;
    ReattemptRequest.find = originals.requestFind;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/user/exams`, {
    headers: {
      authorization: `Bearer ${tokenFor("user-id", "user")}`,
    },
  });
  const exams = await response.json();

  assert.equal(response.status, 200);
  assert.equal(exams[0].requestStatus, "rejected");
  assert.equal(exams[0].attempted, true);
  assert.equal(exams[0].canAttempt, false);
});

test("admin cannot change a reattempt request after it was rejected", async (t) => {
  const originals = {
    adminFindById: Admin.findById,
    requestFindById: ReattemptRequest.findById,
    requestFindByIdAndUpdate: ReattemptRequest.findByIdAndUpdate,
  };
  let updateCalled = false;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  ReattemptRequest.findById = async () => ({
    _id: "request-id",
    status: "rejected",
    used: false,
  });
  ReattemptRequest.findByIdAndUpdate = async () => {
    updateCalled = true;
  };
  t.after(() => {
    Admin.findById = originals.adminFindById;
    ReattemptRequest.findById = originals.requestFindById;
    ReattemptRequest.findByIdAndUpdate = originals.requestFindByIdAndUpdate;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/admin/reattempt-requests/request-id`,
    {
      method: "PUT",
      headers: {
        authorization: `Bearer ${tokenFor("admin-id", "admin")}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ status: "approved" }),
    },
  );

  assert.equal(response.status, 409);
  assert.equal(updateCalled, false);
});

test("admin registration and admin resources reject unauthenticated or user callers", async (t) => {
  const baseUrl = await startServer(t);

  const registration = await fetch(`${baseUrl}/api/admin/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Attacker",
      email: "attacker@example.test",
      password: "a-very-long-test-password",
    }),
  });
  assert.equal(registration.status, 401);

  const adminList = await fetch(`${baseUrl}/api/admin/all`, {
    headers: { authorization: `Bearer ${tokenFor("user-id", "user")}` },
  });
  assert.equal(adminList.status, 403);
});

test("JWT authentication fails closed when the configured secret is weak", () => {
  const originalSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "too-short";
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  try {
    authMiddleware({ header: () => "Bearer token" }, response, () => {
      assert.fail("authentication must not continue with a weak secret");
    });
  } finally {
    process.env.JWT_SECRET = originalSecret;
  }

  assert.equal(response.statusCode, 503);
});

test("public question listing explicitly excludes answer keys", async (t) => {
  const originalFind = Question.find;
  const originalAdminFindById = Admin.findById;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  let answerKeyExcluded = false;
  Question.find = () => {
    const query = {
      select(selection) {
        answerKeyExcluded = selection === "-correctAnswer";
        return this;
      },
      populate() {
        return this;
      },
      sort() {
        const questions = [
          { _id: "question-id", question: "Question?", correctAnswer: "A" },
        ];
        return Promise.resolve(
          answerKeyExcluded
            ? questions.map(({ correctAnswer, ...question }) => question)
            : questions,
        );
      },
    };
    return query;
  };
  t.after(() => {
    Question.find = originalFind;
    Admin.findById = originalAdminFindById;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/education/exam/questions`, {
    headers: {
      authorization: `Bearer ${tokenFor("admin-id", "admin")}`,
    },
  });
  const questions = await response.json();

  assert.equal(response.status, 200);
  assert.equal(answerKeyExcluded, true);
  assert.equal("correctAnswer" in questions[0], false);
});

test("admin authorization uses the active database role", async (t) => {
  const originalFindById = Admin.findById;
  Admin.findById = () => ({
    select: async () => ({
      role: "superadmin",
      isActive: true,
      email: "root@example.test",
    }),
  });
  t.after(() => {
    Admin.findById = originalFindById;
  });

  const req = { user: { userId: "admin-id", role: "admin" } };
  let nextCalled = false;
  await authMiddleware.adminOnly(req, {}, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.user.role, "superadmin");
  assert.equal(req.user.email, "root@example.test");
});

test("user authorization rejects accounts that are not verified", async (t) => {
  const originalFindById = BioData.findById;
  BioData.findById = () => ({
    select: async () => ({ status: "blocked" }),
  });
  t.after(() => {
    BioData.findById = originalFindById;
  });

  const req = { user: { userId: "user-id", role: "user" } };
  const response = {
    statusCode: 200,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  let nextCalled = false;
  await authMiddleware.userOnly(req, response, () => {
    nextCalled = true;
  });

  assert.equal(response.statusCode, 403);
  assert.equal(nextCalled, false);
});

test("static admin user-list routes retain precedence over the id route", async (t) => {
  const originalAdminFindById = Admin.findById;
  const originalBioFind = BioData.find;
  Admin.findById = () => ({
    select: async () => ({
      role: "admin",
      isActive: true,
      email: "admin@example.test",
    }),
  });
  BioData.find = () => ({
    sort: async () => [{ _id: "pending-user", status: "unverified" }],
  });
  t.after(() => {
    Admin.findById = originalAdminFindById;
    BioData.find = originalBioFind;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/users/unverified`, {
    headers: { authorization: `Bearer ${tokenFor("admin-id", "admin")}` },
  });
  const users = await response.json();

  assert.equal(response.status, 200);
  assert.equal(users[0].status, "unverified");
});

// DOB login is an accepted risk (see SECURITY-REVIEW.md, finding #5).
// DOB is stored as YYYY-MM-DD and entered as DDMMYYYY.
test("accounts without a custom password can log in with date of birth (DDMMYYYY)", async (t) => {
  const originalFindOne = BioData.findOne;
  let selectedPassword = false;
  BioData.findOne = () => ({
    select: async (selection) => {
      selectedPassword = selection === "+password";
      return {
        _id: "user-id",
        mobileNumber: "9999999991",
        nameEnglish: "DOB User",
        status: "verified",
        dateOfBirth: "1990-01-01",
        password: "",
      };
    },
  });
  t.after(() => {
    BioData.findOne = originalFindOne;
  });

  const baseUrl = await startServer(t, 1);
  const response = await fetch(`${baseUrl}/api/user/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "198.51.100.30",
    },
    body: JSON.stringify({ phone: "9999999991", password: "01011990" }),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(typeof body.token, "string");
  assert.equal(body.user.phone, "9999999991");
  assert.equal(selectedPassword, true);
});

test("trainees can log in with a registration number and receive the forced-change flag", async (t) => {
  const originalFindOne = BioData.findOne;
  const passwordHash = await bcrypt.hash("temporary-password-123", 4);
  let lookup;
  BioData.findOne = (filter) => {
    lookup = filter;
    return {
      select: async () => ({
        _id: "user-id",
        registrationNumber: "RPSF-2026-0001",
        mobileNumber: "9999999990",
        nameEnglish: "Registration User",
        status: "verified",
        password: passwordHash,
        mustChangePassword: true,
      }),
    };
  };
  t.after(() => {
    BioData.findOne = originalFindOne;
  });

  const baseUrl = await startServer(t, 1);
  const response = await fetch(`${baseUrl}/api/user/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "198.51.100.35",
    },
    body: JSON.stringify({
      loginId: "rpsf-2026-0001",
      password: "temporary-password-123",
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(lookup, { registrationNumber: "RPSF-2026-0001" });
  assert.equal(body.user.registrationNumber, "RPSF-2026-0001");
  assert.equal(body.user.mustChangePassword, true);
});

test("a wrong date of birth is rejected with the generic error", async (t) => {
  const originalFindOne = BioData.findOne;
  BioData.findOne = () => ({
    select: async () => ({
      _id: "user-id",
      mobileNumber: "9999999992",
      nameEnglish: "DOB User",
      status: "verified",
      dateOfBirth: "1990-01-01",
      password: "",
    }),
  });
  t.after(() => {
    BioData.findOne = originalFindOne;
  });

  const baseUrl = await startServer(t, 1);
  const response = await fetch(`${baseUrl}/api/user/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "198.51.100.31",
    },
    body: JSON.stringify({ phone: "9999999992", password: "02021990" }),
  });
  const body = await response.json();

  assert.equal(response.status, 400);
  assert.deepEqual(body, { message: "Invalid credentials" });
});

test("a custom password disables the date-of-birth fallback", async (t) => {
  const originalFindOne = BioData.findOne;
  const passwordHash = await bcrypt.hash("valid-custom-password", 4);
  BioData.findOne = () => ({
    select: async () => ({
      _id: "user-id",
      mobileNumber: "9999999993",
      nameEnglish: "Custom User",
      status: "verified",
      dateOfBirth: "1990-01-01",
      password: passwordHash,
    }),
  });
  t.after(() => {
    BioData.findOne = originalFindOne;
  });

  const baseUrl = await startServer(t, 1);
  const response = await fetch(`${baseUrl}/api/user/login`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": "198.51.100.32",
    },
    body: JSON.stringify({ phone: "9999999993", password: "01011990" }),
  });

  assert.equal(response.status, 400);
});

test("user login returns the same generic error for an unknown phone and wrong password", async (t) => {
  const originalFindOne = BioData.findOne;
  const passwordHash = await bcrypt.hash("valid-custom-password", 4);
  let selectedPassword = false;
  BioData.findOne = ({ mobileNumber }) => ({
    select: async (selection) => {
      selectedPassword = selectedPassword || selection === "+password";
      return mobileNumber === "1234567890"
        ? {
            _id: "user-id",
            mobileNumber,
            nameEnglish: "Test User",
            status: "verified",
            password: passwordHash,
          }
        : null;
    },
  });
  t.after(() => {
    BioData.findOne = originalFindOne;
  });

  const baseUrl = await startServer(t, 1);
  const login = (phone, ip) =>
    fetch(`${baseUrl}/api/user/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({ phone, password: "incorrect-password" }),
    });
  const unknownPhone = await login("0000000000", "198.51.100.10");
  const wrongPassword = await login("1234567890", "198.51.100.11");
  const unknownBody = await unknownPhone.json();
  const wrongPasswordBody = await wrongPassword.json();

  assert.equal(unknownPhone.status, 400);
  assert.equal(wrongPassword.status, 400);
  assert.deepEqual(unknownBody, wrongPasswordBody);
  assert.deepEqual(unknownBody, { message: "Invalid credentials" });
  assert.equal(selectedPassword, true);
});

test("user login limits each login ID to five failed attempts per fifteen minutes", async (t) => {
  const originalFindOne = BioData.findOne;
  BioData.findOne = () => ({
    select: async () => null,
  });
  t.after(() => {
    BioData.findOne = originalFindOne;
  });

  const baseUrl = await startServer(t, 1);
  const attempt = (ip) =>
    fetch(`${baseUrl}/api/user/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": ip,
      },
      body: JSON.stringify({
        loginId: "RPSF-2026-0002",
        password: "wrong-password",
      }),
    });

  for (let count = 0; count < 5; count += 1) {
    assert.equal((await attempt("198.51.100.40")).status, 400);
  }

  // Sixth failed attempt for the same login ID is blocked, even from a new IP.
  const limitedResponse = await attempt("198.51.100.41");
  assert.equal(limitedResponse.status, 429);
});

test("user IP limiter allows 200 failures per fifteen minutes, then blocks", async (t) => {
  const originalFindOne = BioData.findOne;
  BioData.findOne = () => ({
    select: async () => null,
  });
  t.after(() => {
    BioData.findOne = originalFindOne;
  });

  const baseUrl = await startServer(t, 1);
  const attempt = (index) =>
    fetch(`${baseUrl}/api/user/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.56",
      },
      body: JSON.stringify({
        loginId: `SHARED-IP-${String(index).padStart(4, "0")}`,
        password: "wrong-password",
      }),
    });

  for (let index = 0; index < 200; index += 1) {
    const response = await attempt(index);
    if (response.status !== 400) {
      assert.fail(
        `Attempt ${index + 1} returned ${response.status}: ${await response.text()}`,
      );
    }
  }
  assert.equal((await attempt(200)).status, 429);
});

test("successful trainee logins do not count toward the per-IP limit", async (t) => {
  const originalFindOne = BioData.findOne;
  const passwordHash = await bcrypt.hash("valid-custom-password", 4);
  BioData.findOne = () => ({
    select: async () => ({
      _id: "user-id",
      registrationNumber: "RPSF-2026-0003",
      mobileNumber: "9999999996",
      nameEnglish: "Test User",
      status: "verified",
      password: passwordHash,
    }),
  });
  t.after(() => {
    BioData.findOne = originalFindOne;
  });

  const baseUrl = await startServer(t, 1);
  const attempt = () =>
    fetch(`${baseUrl}/api/user/login`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.57",
      },
      body: JSON.stringify({
        loginId: "RPSF-2026-0003",
        password: "valid-custom-password",
      }),
    });

  for (let index = 0; index < 205; index += 1) {
    assert.equal((await attempt()).status, 200);
  }
});

test("temporary-password accounts can change passwords only with the current password", async (t) => {
  const originalFindById = BioData.findById;
  const user = {
    _id: "user-id",
    mobileNumber: "9999999998",
    nameEnglish: "DOB User",
    status: "verified",
    dateOfBirth: "1990-01-01",
    password: "",
    mustChangePassword: true,
    async save() {},
  };
  BioData.findById = () => ({
    select: async () => user,
  });
  t.after(() => {
    BioData.findById = originalFindById;
  });

  const baseUrl = await startServer(t);
  const headers = {
    authorization: `Bearer ${tokenFor("user-id", "user")}`,
    "content-type": "application/json",
  };
  const changed = await fetch(`${baseUrl}/api/user/change-password`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      currentPassword: "01011990",
      newPassword: "a-very-long-password",
      confirmPassword: "a-very-long-password",
    }),
  });

  assert.equal(changed.status, 200);
  assert.equal(await bcrypt.compare("a-very-long-password", user.password), true);
  assert.equal(user.mustChangePassword, false);

  const rejected = await fetch(`${baseUrl}/api/user/change-password`, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      currentPassword: "01011990",
      newPassword: "another-long-password",
      confirmPassword: "another-long-password",
    }),
  });
  assert.equal(rejected.status, 400);
});

test("forced password change blocks profile edits but permits reading the profile", async (t) => {
  const originalFindById = BioData.findById;
  const user = {
    _id: "user-id",
    mobileNumber: "9999999997",
    nameEnglish: "Temporary User",
    status: "verified",
    mustChangePassword: true,
  };
  BioData.findById = () => {
    const query = {
      populate() {
        return query;
      },
      then(resolve, reject) {
        return Promise.resolve(user).then(resolve, reject);
      },
    };
    return { select: () => query };
  };
  t.after(() => {
    BioData.findById = originalFindById;
  });

  const baseUrl = await startServer(t);
  const headers = {
    authorization: `Bearer ${tokenFor("user-id", "user")}`,
  };
  const profile = await fetch(`${baseUrl}/api/user/profile`, { headers });
  const profileEdit = await fetch(`${baseUrl}/api/user/profile`, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ nameEnglish: "Changed" }),
  });

  assert.equal(profile.status, 200);
  assert.equal(profileEdit.status, 403);
  assert.equal((await profileEdit.json()).mustChangePassword, true);
});

test("legacy exam submission binds result ownership to the authenticated user", async (t) => {
  const originals = {
    bioFindById: BioData.findById,
    courseFindById: Course.findById,
    subjectFindById: Subject.findById,
    questionFind: Question.find,
    resultCreate: ExamResult.create,
    resultFindById: ExamResult.findById,
  };
  const userId = "authenticated-user-id";
  const createdResults = [];

  BioData.findById = () => {
    const query = {
      select() {
        return this;
      },
      then(resolve, reject) {
        return Promise.resolve({
          _id: userId,
          status: "verified",
          classId: "aaaaaaaaaaaaaaaaaaaaaaaa",
          mobileNumber: "1234567890",
          email: "user@example.test",
          nameEnglish: "Test User",
        }).then(resolve, reject);
      },
    };
    return query;
  };
  Course.findById = async () => ({
    _id: "course-id",
    classIds: ["aaaaaaaaaaaaaaaaaaaaaaaa"],
  });
  Subject.findById = async () => ({ _id: "subject-id", courseId: "course-id" });
  Question.find = async () => [
    {
      _id: "question-id",
      question: "Question?",
      type: "MCQ",
      correctAnswer: "A",
    },
  ];
  ExamResult.create = async (data) => {
    createdResults.push(data);
    return { _id: "result-id" };
  };
  ExamResult.findById = () => {
    const result = {
      _id: "result-id",
      answers: [{ questionId: "question-id", correctAnswer: "A" }],
      toObject() {
        return {
          _id: this._id,
          answers: this.answers.map((answer) => ({ ...answer })),
        };
      },
    };
    return {
      populate() {
        return this;
      },
      then(resolve, reject) {
        return Promise.resolve(result).then(resolve, reject);
      },
    };
  };
  t.after(() => {
    BioData.findById = originals.bioFindById;
    Course.findById = originals.courseFindById;
    Subject.findById = originals.subjectFindById;
    Question.find = originals.questionFind;
    ExamResult.create = originals.resultCreate;
    ExamResult.findById = originals.resultFindById;
  });

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/education/exam/submit`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${tokenFor(userId, "user")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      userId: "attacker-selected-user-id",
      courseId: "course-id",
      subjectId: "subject-id",
      answers: [{ questionId: "question-id", userAnswer: "A" }],
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 201);
  assert.equal(createdResults[0].userId, userId);
  assert.equal("correctAnswer" in body.data.answers[0], false);
});

test("password policy enforces minimum length and bcrypt byte limit", () => {
  assert.equal(isValidPassword("long-enough-passphrase"), true);
  assert.equal(isValidPassword("short"), false);
  assert.equal(isValidPassword("é".repeat(37)), false);
  assert.equal(Admin.schema.path("password").options.select, false);
  assert.equal(BioData.schema.path("password").options.select, false);
});
