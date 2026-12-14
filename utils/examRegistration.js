const EXAM_TYPES = ["Weekly", "Final", "Supplementary"];

const isValidDate = (value) =>
  value instanceof Date
    ? !Number.isNaN(value.getTime())
    : typeof value === "string" || typeof value === "number"
      ? !Number.isNaN(new Date(value).getTime())
      : false;

const validateRegistrationSettings = ({
  examType,
  registrationRequired,
  registrationOpenAt,
  registrationCloseAt,
  startTime,
}) => {
  if (examType && !EXAM_TYPES.includes(examType)) {
    return "Exam type must be Weekly, Final, or Supplementary";
  }
  if (registrationRequired && !examType) {
    return "Exam type is required when registration approval is enabled";
  }

  const hasOpenAt = registrationOpenAt !== undefined && registrationOpenAt !== null && registrationOpenAt !== "";
  const hasCloseAt = registrationCloseAt !== undefined && registrationCloseAt !== null && registrationCloseAt !== "";
  if (!registrationRequired && !hasOpenAt && !hasCloseAt) return null;
  if (!hasOpenAt || !hasCloseAt) {
    return "Registration opening and closing times are both required";
  }
  if (
    !isValidDate(registrationOpenAt) ||
    !isValidDate(registrationCloseAt) ||
    !isValidDate(startTime)
  ) {
    return "Registration and exam times must be valid dates";
  }

  const openAt = new Date(registrationOpenAt);
  const closeAt = new Date(registrationCloseAt);
  const examStartsAt = new Date(startTime);
  if (openAt >= closeAt) {
    return "Registration must close after it opens";
  }
  if (closeAt >= examStartsAt) {
    return "Registration must close before the exam starts";
  }

  return null;
};

const isRegistrationWindowOpen = (exam, now = new Date()) =>
  exam?.registrationRequired === true &&
  isValidDate(exam.registrationOpenAt) &&
  isValidDate(exam.registrationCloseAt) &&
  now >= new Date(exam.registrationOpenAt) &&
  now < new Date(exam.registrationCloseAt);

module.exports = {
  EXAM_TYPES,
  isRegistrationWindowOpen,
  validateRegistrationSettings,
};
