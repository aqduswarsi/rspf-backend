const bcrypt = require("bcryptjs");
const { createHash } = require("node:crypto");

const panError = "Enter a valid PAN in the format AAAAA9999A";
function normalizePan(value) {
  const pan = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan) ? pan : "";
}

function validateRegistration(data) {
  data.panNumber = normalizePan(data.panNumber);
  if (!data.panNumber) return panError;
  if (typeof data.nameEnglish !== "string" || !data.nameEnglish.trim())
    return "Name is required";
  if (typeof data.mobileNumber !== "string" || !/^\d{10}$/.test(data.mobileNumber.trim()))
    return "Enter a 10-digit mobile number";
  data.mobileNumber = data.mobileNumber.trim();
  if (data.declarationAccepted !== true) return "Please accept the Declaration";
}

// bcrypt truncates after 72 bytes. Mark prehashed values so legacy hashes
// keep their original comparison and a digest cannot be used as a password.
const digest = (value) => createHash("sha256").update(value).digest("base64");
async function hashCustomPassword(value) {
  if (Buffer.byteLength(value) > 72) return "sha256:" + await bcrypt.hash(digest(value), 12);
  return bcrypt.hash(value, 12);
}

async function matchesTraineePassword(user, value) {
  if (typeof value !== "string" || !value) return false;
  if (!user.password) {
    const parts = String(user.dateOfBirth || "").split("-");
    return parts.length === 3 && value === parts.reverse().join("");
  }
  if (user.password.startsWith("sha256:"))
    return bcrypt.compare(digest(value), user.password.slice(7));
  const candidate = user.panLogin ? normalizePan(value) : value;
  if (!candidate || Buffer.byteLength(candidate) > 72) return false;
  return bcrypt.compare(candidate, user.password);
}

module.exports = { normalizePan, panError, validateRegistration, hashCustomPassword, matchesTraineePassword };
