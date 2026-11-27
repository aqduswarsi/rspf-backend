const computeAverage = (feedback) => {
  const sections = [
    feedback.curriculum,
    feedback.instructorRating,
    feedback.methodology,
    feedback.classroom,
    feedback.barrack,
    feedback.food,
    feedback.hygiene,
    feedback.online,
    feedback.physical,
    feedback.women,
    feedback.discipline,
    feedback.learning,
  ];
  let sum = 0;
  let count = 0;
  sections.forEach((section) => {
    if (!section) return;
    Object.values(section).forEach((value) => {
      const number = parseInt(value, 10);
      if (!isNaN(number) && number >= 1 && number <= 5) {
        sum += number;
        count++;
      }
    });
  });
  return count > 0 ? Number((sum / count).toFixed(2)) : 0;
};

const getUserFeedbackPayload = (body) => {
  const {
    _id,
    userId,
    adminReviewed,
    adminReviewedBy,
    adminReviewedAt,
    averageRating,
    createdBy,
    createdAt,
    updatedAt,
    __v,
    adminCategory,
    adminPriority,
    assignedTo,
    actionTaken,
    adminStatus,
    resolutionRemarks,
    verifiedBy,
    reopened,
    ...payload
  } = body;
  return payload;
};

const getAdminFeedbackPayload = (body) => {
  const {
    _id,
    userId,
    adminReviewed,
    adminReviewedBy,
    adminReviewedAt,
    averageRating,
    createdBy,
    createdAt,
    updatedAt,
    __v,
    ...payload
  } = body;
  return payload;
};

const getUserFeedbackResponse = (feedback) => {
  const data = feedback.toObject();
  const {
    userId,
    adminCategory,
    adminPriority,
    assignedTo,
    actionTaken,
    adminStatus,
    resolutionRemarks,
    verifiedBy,
    reopened,
    adminReviewed,
    adminReviewedBy,
    adminReviewedAt,
    ...userData
  } = data;
  return userData;
};

module.exports = {
  computeAverage,
  getUserFeedbackPayload,
  getAdminFeedbackPayload,
  getUserFeedbackResponse,
};
