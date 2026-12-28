const { calculateMark } = require("../../examMarks/services/assessment");
const { Op } = require("sequelize");
const { sequelize, initializeModels } = require("../../../config/mysql");

const {publishedIds, conflict} = require("./classPublication");
const validatePublication = async (examId, target, transaction) => {
  const models = initializeModels();
  const exam = await models.Exam.findByPk(examId, { transaction, lock: !!transaction });
  if (!exam) {
    const error = new Error("Exam not found");
    error.status = 404;
    throw error;
  }
  if (exam.status !== "Open") {
    const error = new Error("Only an Open exam can be published");
    error.status = 409;
    throw error;
  }
  const configurations = await models.ExamSubject.findAll({
    transaction, where: { examId, isActive: true },
  });
  if (!configurations.length) {
    const error = new Error("Exam has no active subject configurations");
    error.status = 409;
    throw error;
  }
  const classIds = [...new Set(configurations.map((item) => item.classId))];
  const locked = publishedIds(exam);
  if (target != null && (!classIds.includes(target) || locked.includes(target)))
    throw conflict("Select a configured, unpublished class");
  const errors = [];
  for (const classId of classIds) {
    if (locked.includes(classId) || (target != null && target !== classId)) continue;
    const [students, summaries, latestMark, classConfigurations] = await Promise.all([
      models.Student.findAll({ transaction,
        where: {
          classId,
          academicYearId: exam.academicYearId,
          status: "Active",
          isActive: true,
        },
        attributes: ["id", "admissionNo", "fullName"],
      }),
      models.ResultSummary.findAll({ transaction, where: { examId, classId } }),
      models.StudentMark.findOne({ transaction,
        where: { examId, classId },
        order: [["updatedAt", "DESC"]],
      }),
      models.ExamSubject.findAll({ transaction, where: { examId, classId, isActive: true } }),
    ]);
    if (!students.length) errors.push({ classId, message: "Class has no active students" });
    const summaryMap = new Map(summaries.map((item) => [item.studentId, item]));
    const latestConfigurationTime = classConfigurations.reduce(
      (latest, item) =>
        !latest || new Date(item.updatedAt) > latest ? new Date(item.updatedAt) : latest,
      null
    );
    const latestInputTime = [latestMark?.updatedAt, latestConfigurationTime]
      .filter(Boolean)
      .map((value) => new Date(value))
      .sort((left, right) => right - left)[0];

    const marks = await models.StudentMark.findAll({ transaction, where: { examId, classId } });
    const markMap = new Map(marks.map((mark) => [mark.studentId + ":" + mark.subjectId, mark]));
    students.forEach((student) => {
      for (const config of classConfigurations) {
        const mark = markMap.get(student.id + ":" + config.subjectId);
        if (!mark || mark.resultStatus === "Missing") {
          errors.push({ classId, studentId: student.id, subjectId: config.subjectId, message: "Mark is missing" });
          continue;
        }
        const status = ["Absent", "Exempted"].includes(mark.resultStatus) ? mark.resultStatus : "Present";
        const record = mark.get ? mark.get({ plain: true }) : mark;
        const checked = calculateMark({ ...record, markStatus: status }, config);
        checked.errors.forEach((message) => errors.push({ classId, studentId: student.id, subjectId: config.subjectId, message }));
        if (!checked.errors.length && status === "Present" && Number(mark.totalMark) !== checked.values.totalMark) errors.push({ classId, studentId: student.id, subjectId: config.subjectId, message: "Stored total differs from enabled component scores; correct marks and recalculate" });
      }
      const summary = summaryMap.get(student.id);
      if (!summary) {
        errors.push({ classId, studentId: student.id, admissionNo: student.admissionNo, message: "Result has not been calculated" });
      } else if (summary.overallStatus === "Incomplete" || summary.subjectsMissing > 0) {
        errors.push({ classId, studentId: student.id, admissionNo: student.admissionNo, message: "Result is incomplete" });
      } else if (latestInputTime && new Date(summary.calculatedAt) < latestInputTime) {
        errors.push({ classId, studentId: student.id, admissionNo: student.admissionNo, message: "Result must be recalculated after the latest mark or configuration change" });
      }
    });
  }
  return { models, exam, classIds, errors };
};

async function publishExam(examId, target) {
  return sequelize.transaction(async transaction => {
    const { exam, classIds, errors, models } = await validatePublication(examId, target, transaction);
    if (errors.length) {
      throw Object.assign(new Error("Resolve the result problems before publishing"), {status:422,details:errors});
    }
    const ids = target == null ? classIds : [...publishedIds(exam), target];
    const full = classIds.every(key => ids.includes(key));
    await models.Exam.update({publishedClassIds:ids, status:full?"Published":"Open",resultsPublished:full},
      {where:{id:examId},transaction});
    return {examId:Number(examId),classes:target==null?classIds.length:1,publishedClassIds:ids};
  });
}

async function unpublishExam(examId, target) {
  const models = initializeModels();
  return sequelize.transaction(async transaction => {
    const exam = await models.Exam.findByPk(examId, {transaction,lock:true});
    if (!exam) throw Object.assign(new Error("Exam not found"), {status:404});
    let ids = publishedIds(exam);
    if (exam.status === "Published" && !ids.length) {
      const configs = await models.ExamSubject.findAll({where:{examId,isActive:true},transaction});
      ids = [...new Set(configs.map(c=>c.classId))];
    }
    if ((!ids.length && exam.status !== "Published") || (target != null && !ids.includes(target)))
      throw conflict("These results are not published");
    const dependency = await models.AnnualResult.findOne({where:{
      withdrawnAt:null, ...(target==null?{}:{classId:target}),
      [Op.or]:[{term1ExamId:examId},{term2ExamId:examId},{supplementaryExamId:examId}]
    }, transaction});
    if (dependency) throw conflict("Withdraw annual result " + dependency.id + " before reopening this exam");
    return exam.update({status:"Open",resultsPublished:false,
      publishedClassIds:target==null?[]:ids.filter(key=>key!==target)}, {transaction});
  });
}
module.exports = {validatePublication,publishExam,unpublishExam};
