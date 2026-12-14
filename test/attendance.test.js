process.env.JWT_SECRET = "test-secret-with-more-than-thirty-two-bytes";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const express = require("express");
const jwt = require("jsonwebtoken");
const test = require("node:test");

const Admin = require("../models/Admin");
const Attendance = require("../models/Attendance");
const BioData = require("../models/BioData");
const Course = require("../models/Course");
const TrainingClass = require("../models/TrainingClass");
const apiRoutes = require("../routes/api");

test("attendance records allow legacy trainees without an assigned class", () => {
  assert.equal(Attendance.schema.path("classId").options.default, null);
  assert.notEqual(Attendance.schema.path("classId").options.required, true);
  assert.deepEqual(Attendance.schema.path("status").enumValues, [
    "present",
    "absent",
    "leave",
    "half-day",
  ]);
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

const tokenFor = (role) =>
  jwt.sign({ userId: "admin-id", role }, process.env.JWT_SECRET);
const userToken = (userId) =>
  jwt.sign({ userId, role: "user" }, process.env.JWT_SECRET);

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

const restore = (t, entries) =>
  t.after(() => {
    for (const [object, methods] of entries) {
      for (const [name, value] of Object.entries(methods)) {
        object[name] = value;
      }
    }
  });

test("attendance endpoints remain admin-protected", async (t) => {
  const originalAdminFindById = Admin.findById;
  restore(t, [[Admin, { findById: originalAdminFindById }]]);
  const baseUrl = await startServer(t);

  const unauthenticated = await fetch(`${baseUrl}/api/attendance/sheet?date=2026-03-10`);
  assert.equal(unauthenticated.status, 401);

  const traineeResponse = await fetch(
    `${baseUrl}/api/attendance/sheet?date=2026-03-10`,
    { headers: { authorization: `Bearer ${tokenFor("user")}` } },
  );
  assert.equal(traineeResponse.status, 403);
  assert.deepEqual(await traineeResponse.json(), { message: "Admin access only" });
});

test("daily sheet returns verified trainees with existing attendance or an unmarked state", async (t) => {
  const originals = [
    [Admin, { findById: Admin.findById }],
    [BioData, { find: BioData.find }],
    [Attendance, { find: Attendance.find }],
  ];
  restore(t, originals);
  stubAdmin();

  const traineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  BioData.find = (filter) => {
    assert.deepEqual(filter, { status: "verified" });
    return resolvedQuery([
      {
        _id: traineeId,
        nameEnglish: "Trainee One",
        traineeRollNumber: "000012",
        registrationNumber: "RPSF-2026-0012",
        classId: { _id: "bbbbbbbbbbbbbbbbbbbbbbbb", name: "Class A" },
        enrollmentCourseId: { _id: "cccccccccccccccccccccccc", name: "Course A" },
        enrollmentBatch: "Batch 1",
      },
    ]);
  };
  Attendance.find = (filter) => {
    assert.equal(filter.date.toISOString(), "2026-03-10T00:00:00.000Z");
    assert.deepEqual(filter.traineeId.$in, [traineeId]);
    return Promise.resolve([
      {
        _id: "dddddddddddddddddddddddd",
        traineeId,
        status: "present",
        leaveType: "",
        remark: "",
      },
    ]);
  };

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/attendance/sheet?date=2026-03-10`,
    { headers: { authorization: `Bearer ${tokenFor("admin")}` } },
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.rows.length, 1);
  assert.equal(body.rows[0].trainee.traineeRollNumber, "000012");
  assert.equal(body.rows[0].trainee.enrollmentNumber, "");
  assert.equal(body.rows[0].trainee.batch, "Batch 1");
  assert.equal(body.rows[0].attendance.status, "present");
});

test("bulk attendance upserts only verified trainees matching the selected roster", async (t) => {
  const originals = [
    [Admin, { findById: Admin.findById }],
    [BioData, { find: BioData.find }],
    [Attendance, { bulkWrite: Attendance.bulkWrite }],
    [TrainingClass, { findById: TrainingClass.findById }],
  ];
  restore(t, originals);
  stubAdmin();

  const traineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const classId = "bbbbbbbbbbbbbbbbbbbbbbbb";
  let writeOperations;
  TrainingClass.findById = async () => ({ _id: classId, name: "Class A" });
  BioData.find = (filter) => {
    assert.equal(filter.status, "verified");
    assert.equal(filter.classId, classId);
    return resolvedQuery([
      {
        _id: traineeId,
        classId: { _id: classId, name: "Class A" },
      },
    ]);
  };
  Attendance.bulkWrite = async (operations) => {
    writeOperations = operations;
    return { upsertedCount: 1, modifiedCount: 0 };
  };

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/attendance`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${tokenFor("admin")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      date: "2026-03-10",
      classId,
      records: [{ traineeId, status: "leave", leaveType: "Medical" }],
    }),
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.upserted, 1);
  assert.equal(writeOperations.length, 1);
  assert.equal(writeOperations[0].updateOne.filter.traineeId, traineeId);
  assert.equal(
    writeOperations[0].updateOne.update.$set.date.toISOString(),
    "2026-03-10T00:00:00.000Z",
  );
  assert.equal(writeOperations[0].updateOne.update.$set.status, "leave");
  assert.equal(writeOperations[0].updateOne.update.$set.leaveType, "Medical");
  assert.equal(writeOperations[0].updateOne.update.$set.markedBy, "admin-id");
  assert.equal(writeOperations[0].updateOne.upsert, true);
});

test("bulk attendance supports half days and remarks without a marked status", async (t) => {
  const originals = [
    [Admin, { findById: Admin.findById }],
    [BioData, { find: BioData.find }],
    [Attendance, { bulkWrite: Attendance.bulkWrite }],
  ];
  restore(t, originals);
  stubAdmin();

  const halfDayTraineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const remarkOnlyTraineeId = "bbbbbbbbbbbbbbbbbbbbbbbb";
  BioData.find = () =>
    resolvedQuery([
      { _id: halfDayTraineeId, classId: null },
      { _id: remarkOnlyTraineeId, classId: null },
    ]);
  let writeOperations;
  Attendance.bulkWrite = async (operations) => {
    writeOperations = operations;
    return { upsertedCount: 2, modifiedCount: 0 };
  };

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/attendance`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${tokenFor("admin")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      date: "2026-03-10",
      records: [
        { traineeId: halfDayTraineeId, status: "half-day" },
        { traineeId: remarkOnlyTraineeId, status: null, remark: "Arrived late" },
      ],
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(writeOperations[0].updateOne.update.$set.status, "half-day");
  assert.equal(writeOperations[1].updateOne.update.$set.status, null);
  assert.equal(writeOperations[1].updateOne.update.$set.remark, "Arrived late");
});

test("attendance rejects invalid dates and incompatible course/class filters", async (t) => {
  const originals = [
    [Admin, { findById: Admin.findById }],
    [TrainingClass, { findById: TrainingClass.findById }],
    [Course, { findById: Course.findById }],
  ];
  restore(t, originals);
  stubAdmin();
  TrainingClass.findById = async (id) => ({ _id: id });
  Course.findById = async (id) => ({
    _id: id,
    classIds: ["dddddddddddddddddddddddd"],
  });

  const baseUrl = await startServer(t);
  const headers = { authorization: `Bearer ${tokenFor("admin")}` };
  const invalidDate = await fetch(
    `${baseUrl}/api/attendance/sheet?date=2026-02-31`,
    { headers },
  );
  assert.equal(invalidDate.status, 400);

  const incompatibleCourse = await fetch(
    `${baseUrl}/api/attendance/sheet?date=2026-03-10&classId=bbbbbbbbbbbbbbbbbbbbbbbb&courseId=cccccccccccccccccccccccc`,
    { headers },
  );
  assert.equal(incompatibleCourse.status, 400);
  assert.match((await incompatibleCourse.json()).message, /not assigned/);
});

test("monthly report includes unmarked verified trainees and excludes leave from percentage", async (t) => {
  const originals = [
    [Admin, { findById: Admin.findById }],
    [BioData, { find: BioData.find }],
    [Attendance, { find: Attendance.find }],
  ];
  restore(t, originals);
  stubAdmin();

  const traineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  BioData.find = () =>
    resolvedQuery([
      {
        _id: traineeId,
        nameEnglish: "Trainee One",
        classId: { _id: "bbbbbbbbbbbbbbbbbbbbbbbb", name: "Class A" },
        enrollmentCourseId: null,
        enrollmentBatch: "",
      },
    ]);
  Attendance.find = (filter) => {
    assert.equal(filter.date.$gte.toISOString(), "2026-03-01T00:00:00.000Z");
    assert.equal(filter.date.$lt.toISOString(), "2026-04-01T00:00:00.000Z");
    return Promise.resolve([
      { traineeId, status: "present" },
      { traineeId, status: "half-day" },
      { traineeId, status: "leave" },
    ]);
  };

  const baseUrl = await startServer(t);
  const response = await fetch(
    `${baseUrl}/api/attendance/report/monthly?month=2026-03`,
    { headers: { authorization: `Bearer ${tokenFor("admin")}` } },
  );
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.rows[0].present, 1);
  assert.equal(body.rows[0].absent, 0);
  assert.equal(body.rows[0].leave, 1);
  assert.equal(body.rows[0].halfDay, 1);
  assert.equal(body.rows[0].percentage, 75);
});

test("attendance list and single-record update use the authenticated admin", async (t) => {
  const originals = [
    [Admin, { findById: Admin.findById }],
    [BioData, { find: BioData.find }],
    [Attendance, {
      find: Attendance.find,
      findByIdAndUpdate: Attendance.findByIdAndUpdate,
    }],
  ];
  restore(t, originals);
  stubAdmin();

  const traineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  const recordId = "dddddddddddddddddddddddd";
  let update;
  BioData.find = () =>
    resolvedQuery([
      {
        _id: traineeId,
        nameEnglish: "Trainee One",
        classId: null,
        enrollmentCourseId: null,
      },
    ]);
  Attendance.find = (filter) => {
    assert.deepEqual(filter.traineeId.$in, [traineeId]);
    return resolvedQuery([
      {
        _id: recordId,
        traineeId: { _id: traineeId, nameEnglish: "Trainee One" },
        status: "absent",
        classId: null,
        markedBy: { name: "Admin One" },
      },
    ]);
  };
  Attendance.findByIdAndUpdate = async (id, fields, options) => {
    update = { id, fields, options };
    return { _id: id, status: fields.$set.status, markedBy: fields.$set.markedBy };
  };

  const baseUrl = await startServer(t);
  const headers = { authorization: `Bearer ${tokenFor("admin")}` };
  const listResponse = await fetch(
    `${baseUrl}/api/attendance?date=2026-03-10&traineeId=${traineeId}`,
    { headers },
  );
  const listBody = await listResponse.json();
  assert.equal(listResponse.status, 200);
  assert.equal(listBody.records[0].status, "absent");

  const updateResponse = await fetch(`${baseUrl}/api/attendance/${recordId}`, {
    method: "PUT",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ status: "present", remark: "Checked" }),
  });
  const updateBody = await updateResponse.json();
  assert.equal(updateResponse.status, 200);
  assert.equal(updateBody.record.status, "present");
  assert.equal(update.fields.$set.remark, "Checked");
  assert.equal(update.fields.$set.markedBy, "admin-id");
  assert.equal(update.options.runValidators, true);
});

test("percentage report applies inclusive date range and rejects reversed ranges", async (t) => {
  const originals = [
    [Admin, { findById: Admin.findById }],
    [BioData, { find: BioData.find }],
    [Attendance, { find: Attendance.find }],
  ];
  restore(t, originals);
  stubAdmin();

  const traineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  BioData.find = () =>
    resolvedQuery([
      {
        _id: traineeId,
        nameEnglish: "Trainee One",
        classId: null,
        enrollmentCourseId: null,
      },
    ]);
  Attendance.find = (filter) => {
    assert.equal(filter.date.$gte.toISOString(), "2026-03-10T00:00:00.000Z");
    assert.equal(filter.date.$lt.toISOString(), "2026-03-13T00:00:00.000Z");
    return Promise.resolve([{ traineeId, status: "present" }]);
  };

  const baseUrl = await startServer(t);
  const headers = { authorization: `Bearer ${tokenFor("admin")}` };
  const response = await fetch(
    `${baseUrl}/api/attendance/report/percentage?from=2026-03-10&to=2026-03-12`,
    { headers },
  );
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.rows[0].percentage, 100);

  const reversedResponse = await fetch(
    `${baseUrl}/api/attendance/report/percentage?from=2026-03-13&to=2026-03-12`,
    { headers },
  );
  assert.equal(reversedResponse.status, 400);
});

test("trainee attendance history includes remarks and half-day summary", async (t) => {
  const originals = [
    [BioData, { findById: BioData.findById }],
    [Attendance, { find: Attendance.find }],
  ];
  restore(t, originals);

  const traineeId = "aaaaaaaaaaaaaaaaaaaaaaaa";
  BioData.findById = () => ({
    select: async () => ({
      _id: traineeId,
      status: "verified",
      mobileNumber: "1234567890",
      nameEnglish: "Trainee One",
      classId: null,
      mustChangePassword: false,
    }),
  });
  let attendanceFindCount = 0;
  Attendance.find = (filter) => {
    attendanceFindCount += 1;
    assert.equal(filter.traineeId, traineeId);
    const result =
      attendanceFindCount === 1
        ? [{ date: new Date("2026-03-10"), status: "half-day", remark: "Left early" }]
        : [
            { status: "present" },
            { status: "half-day" },
            { status: "leave" },
          ];
    const query = {
      sort() {
        return query;
      },
      limit() {
        return query;
      },
      select() {
        return query;
      },
      then(resolve, reject) {
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return query;
  };

  const baseUrl = await startServer(t);
  const response = await fetch(`${baseUrl}/api/user/attendance`, {
    headers: { authorization: `Bearer ${userToken(traineeId)}` },
  });
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(body.summary.halfDay, 1);
  assert.equal(body.summary.totalMarked, 3);
  assert.equal(body.summary.percentage, 75);
  assert.equal(body.history[0].remark, "Left early");
});
