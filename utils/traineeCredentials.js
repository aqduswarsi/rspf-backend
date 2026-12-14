const bcrypt = require("bcryptjs");
const { randomInt } = require("node:crypto");
const BioData = require("../models/BioData");
const RegistrationSequence = require("../models/RegistrationSequence");

const TEMP_PASSWORD_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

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
    "registrationNumber status +password",
  );
  if (!currentUser) return null;
  if (expectedStatus && currentUser.status !== expectedStatus) return null;

  const registrationNumber = await assignRegistrationNumberIfMissing(userId);
  if (!registrationNumber) return null;

  const temporaryPassword = generateTemporaryPassword();
  const password = await bcrypt.hash(temporaryPassword, 12);
  const filter = { _id: userId };
  if (expectedStatus) filter.status = expectedStatus;
  filter.$or = currentUser.password
    ? [{ password: currentUser.password }]
    : [{ password: "" }, { password: { $exists: false } }];

  const user = await BioData.findOneAndUpdate(
    filter,
    {
      $set: {
        ...updates,
        registrationNumber,
        password,
        mustChangePassword: true,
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
  const registrationNumber = await generateRegistrationNumber();
  const temporaryPassword = generateTemporaryPassword();
  const password = await bcrypt.hash(temporaryPassword, 12);
  const user = await BioData.create({
    ...userData,
    registrationNumber,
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
  createVerifiedTrainee,
  generateRegistrationNumber,
  generateTemporaryPassword,
  issueCredentialsForUser,
};
