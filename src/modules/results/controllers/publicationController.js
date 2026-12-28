const { publishExam, unpublishExam } = require("../services/resultPublicationService");

function target(req) {
  if (req.params.classId === undefined) return undefined;
  const key = Number(req.params.classId);
  if (!Number.isSafeInteger(key) || key <= 0) throw Object.assign(new Error("Invalid class"), {status:400});
  return key;
}
const handleError = (res, error) =>
  res.status(error.status || 500).json({
    message: error.message,
    ...(error.details && { errors: error.details }),
  });

exports.publishExamResults = async (req, res) => {
  try {
    const summary = await publishExam(req.params.examId, target(req));
    res.status(200).json({ message: (req.params.classId ? "Class" : "Exam") + " results published successfully", summary });
  } catch (error) { handleError(res, error); }
};

exports.unpublishExamResults = async (req, res) => {
  try {
    const exam = await unpublishExam(req.params.examId, target(req));
    res.status(200).json({ message: (req.params.classId ? "Class" : "Exam") + " results unpublished successfully", data: exam.get({ plain: true }) });
  } catch (error) { handleError(res, error); }
};
