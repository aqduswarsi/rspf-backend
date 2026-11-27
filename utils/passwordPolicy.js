const MIN_PASSWORD_LENGTH = 12;
const MAX_BCRYPT_BYTES = 72;

const isValidPassword = (password) =>
  typeof password === "string" &&
  password.length >= MIN_PASSWORD_LENGTH &&
  Buffer.byteLength(password, "utf8") <= MAX_BCRYPT_BYTES;

module.exports = { isValidPassword };
