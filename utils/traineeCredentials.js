const bcrypt = require("bcryptjs");
const { normalizePan, panError } = require("./traineePassword");
const BioData = require("../models/BioData");
const RegistrationSequence = require("../models/RegistrationSequence");
const TraineeRollSequence = require("../models/TraineeRollSequence");
const { generateEnrollmentNumber } = require("./traineeEnrollment");

const TRAINEE_ROLL_SEQUENCE_ID = "trainee-roll-number";
const MAX_TRAINEE_ROLL_NUMBER = 999999;

const generateRegistrationNumber = async (date = new Date()) => {
  const year = date.getUTCFullYear();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const counter = await RegistrationSequence.findOneAndUpdate(
        { _id: year },
        { $inc: { sequence: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
      if (!counter) throw new Error("Could not allocate registration number");
      return `RPSF-${year}-${String(counter.sequence).padStart(4, "0")}`;
    } catch (err) {
      if (err.code !== 11000 || attempt === 4) throw err;
    }
  }

  throw new Error("Could not allocate registration number");
};

const generateTraineeRollNumber = async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const counter = await TraineeRollSequence.findOneAndUpdate(
        { _id: TRAINEE_ROLL_SEQUENCE_ID },
        { $inc: { sequence: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
      if (!counter) throw new Error("Could not allocate trainee roll number");
      if (
        !Number.isInteger(counter.sequence) ||
        counter.sequence < 1 ||
        counter.sequence > MAX_TRAINEE_ROLL_NUMBER
      ) {
        throw new Error("Six-digit trainee roll number sequence is exhausted");
      }
      return String(counter.sequence).padStart(6, "0");
    } catch (err) {
      if (err.code !== 11000 || attempt === 4) throw err;
    }
  }

  throw new Error("Could not allocate trainee roll number");
};

const assignTraineeRollNumberIfMissing = async (
  userId,
  { expectedStatus } = {},
) => {
  let user = await BioData.findById(userId).select(
    "traineeRollNumber status",
  );
  if (!user || (expectedStatus && user.status !== expectedStatus)) return null;
  if (user.traineeRollNumber) return user.traineeRollNumber;

  const candidate = await generateTraineeRollNumber();
  const filter = {
    _id: userId,
    traineeRollNumber: { $in: [null, ""] },
  };
  if (expectedStatus) filter.status = expectedStatus;

  const assigned = await BioData.findOneAndUpdate(
    filter,
    { $set: { traineeRollNumber: candidate } },
    { new: true, runValidators: true },
  );
  if (assigned?.traineeRollNumber) return assigned.traineeRollNumber;

  user = await BioData.findById(userId).select("traineeRollNumber status");
  if (user?.traineeRollNumber) return user.traineeRollNumber;
  if (!user || (expectedStatus && user.status !== expectedStatus)) return null;
  throw new Error("Could not assign trainee roll number");
};

const issueCredentialsForUser = async (userId, { updates, expectedStatus }) => {
  const verifying = expectedStatus === "unverified";
  if (!verifying && expectedStatus !== "verified") return null;
  const current = await BioData.findById(userId).select("-password");
  if (!current || current.status !== expectedStatus) return null;

  const filter = { _id: userId, status: expectedStatus };
  const changes = {};
  if (verifying) {
    const panNumber = normalizePan(current.panNumber);
    if (!panNumber) return { error: panError };
    filter.panNumber = current.panNumber;
    Object.assign(changes, updates, {
      panNumber,
      password: await bcrypt.hash(panNumber, 12),
      panLogin: true,
      mustChangePassword: false,
    });
  }

  // Commit all missing numbers together, only if they are still missing.
  for (const [field, generate] of [
    ["registrationNumber", generateRegistrationNumber],
    ["traineeRollNumber", generateTraineeRollNumber],
    ["enrollmentNumber", generateEnrollmentNumber],
  ]) {
    if (current[field]) continue;
    filter[field] = { $in: [null, ""] };
    changes[field] = await generate();
  }
  if (verifying && changes.enrollmentNumber && !current.joiningDate)
    changes.joiningDate = new Date();
  if (!Object.keys(changes).length) return { user: current };
  const user = await BioData.findOneAndUpdate(
    filter, { $set: changes }, { new: true, runValidators: true },
  );
  return user ? { user } : null;
};

const createVerifiedTrainee = async (userData) => {
  const panNumber = normalizePan(userData.panNumber);
  if (!panNumber) throw new Error(panError);
  const [registrationNumber, traineeRollNumber, enrollmentNumber, password] =
    await Promise.all([
      generateRegistrationNumber(),
      generateTraineeRollNumber(),
      generateEnrollmentNumber(),
      bcrypt.hash(panNumber, 12),
    ]);
  const user = await BioData.create({
    ...userData,
    panNumber,
    registrationNumber,
    traineeRollNumber,
    enrollmentNumber,
    joiningDate: userData.joiningDate || new Date(),
    password,
    panLogin: true,
    mustChangePassword: false,
  });
  return { user };
};

module.exports = {
  assignTraineeRollNumberIfMissing,
  createVerifiedTrainee,
  generateRegistrationNumber,
  generateTraineeRollNumber,
  issueCredentialsForUser,
};
