const BioData = require("../models/BioData");
const EnrollmentSequence = require("../models/EnrollmentSequence");

const generateEnrollmentNumber = async (date = new Date()) => {
  const year = date.getUTCFullYear();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const counter = await EnrollmentSequence.findOneAndUpdate(
        { _id: year },
        { $inc: { sequence: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
      if (!counter) throw new Error("Could not allocate enrollment number");
      // Format: RPSF-ENR-<UTC year>-<4-digit sequence>.
      return `RPSF-ENR-${year}-${String(counter.sequence).padStart(4, "0")}`;
    } catch (err) {
      if (err.code !== 11000 || attempt === 4) throw err;
    }
  }

  throw new Error("Could not allocate enrollment number");
};

const assignEnrollmentNumberIfMissing = async (
  userId,
  { expectedStatus } = {},
) => {
  let user = await BioData.findById(userId).select(
    "enrollmentNumber status",
  );
  if (!user || (expectedStatus && user.status !== expectedStatus)) return null;
  if (user.enrollmentNumber) return user.enrollmentNumber;

  const candidate = await generateEnrollmentNumber();
  const filter = {
    _id: userId,
    enrollmentNumber: { $in: [null, ""] },
  };
  if (expectedStatus) filter.status = expectedStatus;

  const assigned = await BioData.findOneAndUpdate(
    filter,
    { $set: { enrollmentNumber: candidate } },
    { new: true, runValidators: true },
  );
  if (assigned?.enrollmentNumber) return assigned.enrollmentNumber;

  user = await BioData.findById(userId).select("enrollmentNumber status");
  if (user?.enrollmentNumber) return user.enrollmentNumber;
  if (!user || (expectedStatus && user.status !== expectedStatus)) return null;
  throw new Error("Could not assign enrollment number");
};

module.exports = { assignEnrollmentNumberIfMissing, generateEnrollmentNumber };
