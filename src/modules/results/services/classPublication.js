const conflict = message => Object.assign(new Error(message), { status: 409 });

function publishedIds(exam) {
  const value = exam?.publishedClassIds;
  return (typeof value === "string" ? JSON.parse(value) : value || []).map(Number);
}
function isPublished(exam, classId) {
  return !!exam && ((exam.status === "Published" && exam.resultsPublished) ||
    (exam.status === "Open" && publishedIds(exam).includes(Number(classId))));
}
function assertWritable(exam, classId) {
  if (!exam || exam.status !== "Open" || exam.resultsPublished || isPublished(exam, classId))
    throw conflict("This class is locked. Unpublish its results before making changes.");
}
async function lockWritable(models, examId, classId, transaction) {
  const exam = await models.Exam.findByPk(examId, { transaction, lock: true });
  assertWritable(exam, classId);
}
module.exports = { publishedIds, isPublished, assertWritable, lockWritable, conflict };
