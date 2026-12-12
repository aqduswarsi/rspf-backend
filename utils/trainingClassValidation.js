const TrainingClass = require("../models/TrainingClass");

const isObjectId = (value) =>
  typeof value === "string" && /^[a-f\d]{24}$/i.test(value);

const validateClassIds = async (classIds) => {
  if (!Array.isArray(classIds) || !classIds.every(isObjectId)) {
    return { error: "classIds must be an array of valid class IDs" };
  }

  const normalizedIds = classIds.map((id) => id.toLowerCase());
  if (new Set(normalizedIds).size !== normalizedIds.length) {
    return { error: "classIds cannot contain duplicates" };
  }

  const existingCount = await TrainingClass.countDocuments({
    _id: { $in: normalizedIds },
  });
  if (existingCount !== normalizedIds.length) {
    return { error: "One or more classes were not found" };
  }

  return { classIds: normalizedIds };
};

const validateClassId = async (classId, allowUnassigned = false) => {
  if (allowUnassigned && (classId === null || classId === "")) {
    return { classId: null };
  }
  if (!isObjectId(classId)) {
    return { error: "A valid classId is required" };
  }

  const trainingClass = await TrainingClass.exists({ _id: classId });
  if (!trainingClass) return { error: "Class not found" };

  return { classId: trainingClass._id };
};

module.exports = { validateClassId, validateClassIds };
