const bcrypt = require("bcryptjs");
const { randomInt } = require("node:crypto");
const BioData = require("../models/BioData");
const RegistrationSequence = require("../models/RegistrationSequence");
const TraineeRollSequence = require("../models/TraineeRollSequence");
const { generateEnrollmentNumber } = require("./traineeEnrollment");

const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
const TRAINEE_ROLL_SEQUENCE_ID = "trainee-roll-number";
const MAX_TRAINEE_ROLL_NUMBER = 999999;

const generateTemporaryPassword = () => {
  return Array.from({ length: 12 }, () =>
    TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)],
  ).join("");
};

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

const assignRegistrationNumberIfMissing = async (userId) => {
  let user = await BioData.findById(userId).select("registrationNumber");
  if (!user) return null;
  if (user.registrationNumber) return user.registrationNumber;

  const candidate = await generateRegistrationNumber();
  const assigned = await BioData.findOneAndUpdate(
    {
      _id: userId,
      $or: [
        { registrationNumber: { $exists: false } },
        { registrationNumber: null },
        { registrationNumber: "" },
      ],
    },
    { $set: { registrationNumber: candidate } },
    { new: true, runValidators: true },
  );
  if (assigned?.registrationNumber) return assigned.registrationNumber;

  user = await BioData.findById(userId).select("registrationNumber");
  if (!user?.registrationNumber) {
    throw new Error("Could not assign registration number");
  }
  return user.registrationNumber;
};

const issueCredentialsForUser = async (
  userId,
  { updates = {}, expectedStatus } = {},
) => {
  const currentUser = await BioData.findById(userId).select(
    "registrationNumber traineeRollNumber enrollmentNumber joiningDate status +password",
  );
  if (!currentUser) return null;
  if (expectedStatus && currentUser.status !== expectedStatus) return null;

  const registrationNumber = await assignRegistrationNumberIfMissing(userId);
  if (!registrationNumber) return null;

  const generatedTraineeRollNumber =
    expectedStatus === "unverified" && !currentUser.traineeRollNumber
      ? await generateTraineeRollNumber()
      : "";
  const generatedEnrollmentNumber =
    expectedStatus === "unverified" && !currentUser.enrollmentNumber
      ? await generateEnrollmentNumber()
      : "";
  const temporaryPassword = generateTemporaryPassword();
  const password = await bcrypt.hash(temporaryPassword, 12);
  const filter = { _id: userId };
  if (expectedStatus) filter.status = expectedStatus;
  filter.$or = currentUser.password
    ? [{ password: currentUser.password }]
    : [{ password: "" }, { password: { $exists: false } }];
  if (generatedTraineeRollNumber) {
    filter.traineeRollNumber = { $in: [null, ""] };
  }
  if (generatedEnrollmentNumber) {
    filter.enrollmentNumber = { $in: [null, ""] };
  }

  const user = await BioData.findOneAndUpdate(
    filter,
    {
      $set: {
        ...updates,
        registrationNumber,
        password,
        mustChangePassword: true,
        ...(generatedTraineeRollNumber
          ? { traineeRollNumber: generatedTraineeRollNumber }
          : {}),
        ...(generatedEnrollmentNumber
          ? {
              enrollmentNumber: generatedEnrollmentNumber,
              joiningDate:
                updates.joiningDate || currentUser.joiningDate || new Date(),
            }
          : {}),
      },
    },
    { new: true, runValidators: true },
  );
  if (!user) return null;

  return {
    user,
    credentials: {
      registrationNumber,
      temporaryPassword,
      nameEnglish: user.nameEnglish || "",
    },
  };
};

const createVerifiedTrainee = async (userData) => {
  const [registrationNumber, traineeRollNumber, enrollmentNumber] =
    await Promise.all([
      generateRegistrationNumber(),
      generateTraineeRollNumber(),
      generateEnrollmentNumber(),
    ]);
  const temporaryPassword = generateTemporaryPassword();
  const password = await bcrypt.hash(temporaryPassword, 12);
  const user = await BioData.create({
    ...userData,
    registrationNumber,
    traineeRollNumber,
    enrollmentNumber,
    joiningDate: userData.joiningDate || new Date(),
    password,
    mustChangePassword: true,
  });

  return {
    user,
    credentials: {
      registrationNumber,
      temporaryPassword,
      nameEnglish: user.nameEnglish || "",
    },
  };
};

module.exports = {
  assignRegistrationNumberIfMissing,
  assignTraineeRollNumberIfMissing,
  createVerifiedTrainee,
  generateRegistrationNumber,
  generateTraineeRollNumber,
  generateTemporaryPassword,
  issueCredentialsForUser,
};
