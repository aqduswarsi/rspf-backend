const express = require("express");
const mongoose = require("mongoose");
const Attendance = require("../../models/Attendance");
const BioData = require("../../models/BioData");
const Course = require("../../models/Course");
const TrainingClass = require("../../models/TrainingClass");

const router = express.Router();
const ATTENDANCE_STATUSES = new Set([
  "present",
  "absent",
  "leave",
  "half-day",
]);
const TRAINEE_FIELDS =
  "nameEnglish rank battalion employeeNumber traineeRollNumber rollNumber registrationNumber enrollmentNumber mobileNumber classId enrollmentCourseId enrollmentBatch";

const normalizeDate = (value) => {
  if (typeof value !== "string" || !value.trim()) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    const date = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString().slice(0, 10) === value ? date : null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
};

const sameId = (left, right) =>
  (left?._id || left)?.toString() === (right?._id || right)?.toString();
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const validateFilters = ({ classId, courseId, batch }) => {
  for (const [name, value] of Object.entries({ classId, courseId })) {
    if (value !== undefined && !mongoose.isValidObjectId(value)) {
      return { status: 400, error: `Invalid ${name}` };
    }
  }
  if (batch !== undefined && typeof batch !== "string") {
    return { status: 400, error: "Batch must be text" };
  }
  return null;
};

const getTrainees = async ({ classId, courseId, batch }) => {
  const filterError = validateFilters({ classId, courseId, batch });
  if (filterError) return filterError;

  const query = { status: "verified" };
  if (classId) {
    const trainingClass = await TrainingClass.findById(classId);
    if (!trainingClass) return { status: 404, error: "Class not found" };
    query.classId = classId;
  }

  if (courseId) {
    const course = await Course.findById(courseId);
    if (!course) return { status: 404, error: "Course not found" };
    const courseClassIds = course.classIds || [];
    if (classId && !courseClassIds.some((id) => sameId(id, classId))) {
      return {
        status: 400,
        error: "Course is not assigned to the selected class",
      };
    }
    if (!classId) query.classId = { $in: courseClassIds };
    query.$or = [
      { enrollmentCourseId: courseId },
      { enrollmentCourseId: null },
      { enrollmentCourseId: "" },
    ];
  }

  if (batch?.trim()) {
    query.enrollmentBatch = new RegExp(
      `^${escapeRegex(batch.trim())}$`,
      "i",
    );
  }

  const trainees = await BioData.find(query)
    .select(TRAINEE_FIELDS)
    .populate("classId", "name")
    .populate("enrollmentCourseId", "name")
    .sort({ nameEnglish: 1 });
  return { trainees };
};

const traineeSummary = (trainee) => ({
  _id: trainee._id,
  nameEnglish: trainee.nameEnglish || "",
  rank: trainee.rank || "",
  battalion: trainee.battalion || "",
  employeeNumber: trainee.employeeNumber || "",
  traineeRollNumber: trainee.traineeRollNumber || "",
  rollNumber: trainee.rollNumber || "",
  registrationNumber: trainee.registrationNumber || "",
  enrollmentNumber: trainee.enrollmentNumber || "",
  mobileNumber: trainee.mobileNumber || "",
  classId: trainee.classId?._id || trainee.classId || null,
  className: trainee.classId?.name || "",
  courseId: trainee.enrollmentCourseId?._id || trainee.enrollmentCourseId || null,
  courseName: trainee.enrollmentCourseId?.name || "",
  batch: trainee.enrollmentBatch || "",
});

const buildReportRows = (trainees, records) => {
  const rowsByTrainee = new Map(
    trainees.map((trainee) => [
      trainee._id.toString(),
      {
        trainee: traineeSummary(trainee),
        present: 0,
        absent: 0,
        leave: 0,
        halfDay: 0,
        totalMarked: 0,
        percentage: 0,
      },
    ]),
  );

  for (const record of records) {
    const row = rowsByTrainee.get(record.traineeId.toString());
    if (!row) continue;
    if (ATTENDANCE_STATUSES.has(record.status)) {
      row[record.status === "half-day" ? "halfDay" : record.status] += 1;
      row.totalMarked += 1;
    }
  }

  return [...rowsByTrainee.values()]
    .map((row) => {
      const attendanceDays = row.present + row.absent + row.halfDay;
      return {
        ...row,
        percentage:
          attendanceDays > 0
            ? Number(
                (((row.present + row.halfDay / 2) / attendanceDays) * 100).toFixed(
                  2,
                ),
              )
            : 0,
      };
    })
    .sort((left, right) =>
      left.trainee.nameEnglish.localeCompare(right.trainee.nameEnglish),
    );
};

router.post("/attendance", async (req, res) => {
  try {
    const { date, classId, courseId, batch, records } = req.body;
    const normalizedDate = normalizeDate(date);
    if (!normalizedDate) {
      return res.status(400).json({ message: "A valid attendance date is required" });
    }
    if (!Array.isArray(records) || records.length === 0) {
      return res.status(400).json({ message: "At least one trainee is required" });
    }
    if (
      records.some(
        (record) =>
          !record ||
          !mongoose.isValidObjectId(record.traineeId) ||
          (record.status != null &&
            !ATTENDANCE_STATUSES.has(record.status)) ||
          (record.status == null &&
            (typeof record.remark !== "string" || !record.remark.trim())) ||
          (record.leaveType !== undefined &&
            typeof record.leaveType !== "string") ||
          (record.remark !== undefined && typeof record.remark !== "string"),
      )
    ) {
      return res.status(400).json({ message: "Attendance records are invalid" });
    }
    const traineeIds = records.map((record) => record.traineeId.toString());
    if (new Set(traineeIds).size !== traineeIds.length) {
      return res.status(400).json({ message: "Duplicate trainees in attendance list" });
    }

    const eligibleResult = await getTrainees({ classId, courseId, batch });
    if (eligibleResult.error) {
      return res
        .status(eligibleResult.status)
        .json({ message: eligibleResult.error });
    }
    const eligibleTrainees = eligibleResult.trainees;
    const eligibleById = new Map(
      eligibleTrainees.map((trainee) => [trainee._id.toString(), trainee]),
    );
    if (records.some((record) => !eligibleById.has(record.traineeId.toString()))) {
      return res.status(400).json({
        message: "All trainees must be verified and match the selected filters",
      });
    }

    const operations = records.map((record) => {
      const trainee = eligibleById.get(record.traineeId.toString());
      const classIdForTrainee = trainee.classId?._id || trainee.classId;
      return {
        updateOne: {
          filter: { traineeId: trainee._id, date: normalizedDate },
          update: {
            $set: {
              traineeId: trainee._id,
              classId: classIdForTrainee,
              date: normalizedDate,
              status: record.status || null,
              leaveType: record.leaveType?.trim() || "",
              remark: record.remark?.trim() || "",
              markedBy: req.user.userId,
            },
          },
          upsert: true,
        },
      };
    });

    const result = await Attendance.bulkWrite(operations, {
      ordered: true,
    });
    res.json({
      message: "Attendance saved",
      upserted: result.upsertedCount,
      modified: result.modifiedCount,
    });
  } catch (error) {
    console.error("Attendance save error:", error);
    res.status(500).json({ message: "Failed to save attendance" });
  }
});

router.get("/attendance/sheet", async (req, res) => {
  try {
    const { date, classId, courseId, batch } = req.query;
    const normalizedDate = normalizeDate(date);
    if (!normalizedDate) {
      return res.status(400).json({ message: "A valid attendance date is required" });
    }

    const result = await getTrainees({ classId, courseId, batch });
    if (result.error) {
      return res.status(result.status).json({ message: result.error });
    }

    const traineeIds = result.trainees.map((trainee) => trainee._id);
    const marked = await Attendance.find({
      date: normalizedDate,
      traineeId: { $in: traineeIds },
    });
    const markedById = new Map(
      marked.map((record) => [record.traineeId.toString(), record]),
    );
    const rows = result.trainees.map((trainee) => {
      const record = markedById.get(trainee._id.toString());
      return {
        trainee: traineeSummary(trainee),
        attendance: record
          ? {
              _id: record._id,
              status: record.status,
              leaveType: record.leaveType || "",
              remark: record.remark || "",
            }
          : null,
      };
    });
    res.json({ date: normalizedDate, rows });
  } catch (error) {
    console.error("Attendance sheet error:", error);
    res.status(500).json({ message: "Failed to fetch attendance sheet" });
  }
});

router.get("/attendance", async (req, res) => {
  try {
    const { date, classId, courseId, batch, traineeId } = req.query;
    const normalizedDate = date ? normalizeDate(date) : null;
    if (date && !normalizedDate) {
      return res.status(400).json({ message: "Invalid attendance date" });
    }
    if (traineeId && !mongoose.isValidObjectId(traineeId)) {
      return res.status(400).json({ message: "Invalid traineeId" });
    }
    const result = await getTrainees({ classId, courseId, batch });
    if (result.error) {
      return res.status(result.status).json({ message: result.error });
    }

    const traineeIds = result.trainees
      .map((trainee) => trainee._id)
      .filter((id) => !traineeId || sameId(id, traineeId));
    const query = { traineeId: { $in: traineeIds } };
    if (normalizedDate) query.date = normalizedDate;
    const records = await Attendance.find(query)
      .populate("traineeId", TRAINEE_FIELDS)
      .populate("classId", "name")
      .populate("markedBy", "name email")
      .sort({ date: -1 });
    res.json({ records });
  } catch (error) {
    console.error("Attendance list error:", error);
    res.status(500).json({ message: "Failed to fetch attendance" });
  }
});

router.put("/attendance/:id", async (req, res) => {
  try {
    const { status, leaveType = "", remark = "" } = req.body;
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: "Invalid attendance record ID" });
    }
    if (!ATTENDANCE_STATUSES.has(status)) {
      return res.status(400).json({ message: "Invalid attendance status" });
    }
    if (typeof leaveType !== "string" || typeof remark !== "string") {
      return res.status(400).json({ message: "Leave type and remark must be text" });
    }

    const updated = await Attendance.findByIdAndUpdate(
      req.params.id,
      {
        $set: {
          status,
          leaveType: leaveType.trim(),
          remark: remark.trim(),
          markedBy: req.user.userId,
        },
      },
      { new: true, runValidators: true },
    );
    if (!updated) return res.status(404).json({ message: "Record not found" });
    res.json({ record: updated });
  } catch (error) {
    console.error("Attendance update error:", error);
    res.status(500).json({ message: "Failed to update attendance" });
  }
});

router.get("/attendance/report/monthly", async (req, res) => {
  try {
    const { month, classId, courseId, batch } = req.query;
    const monthMatch = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month || "");
    if (!monthMatch) {
      return res.status(400).json({ message: "month must be YYYY-MM" });
    }
    const year = Number(monthMatch[1]);
    const monthIndex = Number(monthMatch[2]) - 1;
    const start = new Date(Date.UTC(year, monthIndex, 1));
    const end = new Date(Date.UTC(year, monthIndex + 1, 1));

    const result = await getTrainees({ classId, courseId, batch });
    if (result.error) {
      return res.status(result.status).json({ message: result.error });
    }
    const records = await Attendance.find({
      traineeId: { $in: result.trainees.map((trainee) => trainee._id) },
      date: { $gte: start, $lt: end },
    });
    res.json({ month, rows: buildReportRows(result.trainees, records) });
  } catch (error) {
    console.error("Monthly attendance report error:", error);
    res.status(500).json({ message: "Failed to generate monthly report" });
  }
});

router.get("/attendance/report/percentage", async (req, res) => {
  try {
    const { from, to, classId, courseId, batch } = req.query;
    const start = normalizeDate(from);
    const lastDate = normalizeDate(to);
    if (!start || !lastDate) {
      return res.status(400).json({
        message: "Valid from and to dates are required",
      });
    }
    if (start > lastDate) {
      return res.status(400).json({ message: "from date must not be after to date" });
    }
    const endExclusive = new Date(lastDate.getTime() + 24 * 60 * 60 * 1000);

    const result = await getTrainees({ classId, courseId, batch });
    if (result.error) {
      return res.status(result.status).json({ message: result.error });
    }
    const records = await Attendance.find({
      traineeId: { $in: result.trainees.map((trainee) => trainee._id) },
      date: { $gte: start, $lt: endExclusive },
    });
    res.json({ from, to, rows: buildReportRows(result.trainees, records) });
  } catch (error) {
    console.error("Attendance percentage report error:", error);
    res.status(500).json({ message: "Failed to generate percentage report" });
  }
});

module.exports = router;
