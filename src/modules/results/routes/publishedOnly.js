const { initializeModels } = require("../../../config/mysql");

const {isPublished} = require("../services/classPublication");
module.exports = async (req, res, next) => {
  if (["SuperAdmin", "ExamManager"].includes(req.user.role)) return next();
  try {
    const id = req.query.examId;
    if (typeof id !== "string" || !/^[1-9]\d*$/.test(id))
      return res.status(400).json({ message: "A single examId is required" });
    const models = initializeModels();
    const exam = await models.Exam.findByPk(id);
    let classId = req.params.classId;
    if (req.params.studentId) {
      const result = await models.ResultSummary.findOne({where:{examId:id,studentId:req.params.studentId}});
      classId = result?.classId;
    } else if (req.params.subjectId) {
      if (typeof req.query.classId !== "string" || !/^[1-9]\d*$/.test(req.query.classId))
        return res.status(400).json({message:"A single classId is required"});
      classId = req.query.classId;
    }
    if (!isPublished(exam,classId))
      return res.status(403).json({ message: "Only published results are available" });
    next();
  } catch (error) { next(error); }
};
