const { createHash } = require("node:crypto");
const { sequelize, initializeModels } = require("../../../config/mysql");
const { calculateAnnual, fail } = require("./annualCalculation");

function positive(value) {
  if (!["string","number"].includes(typeof value) || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    fail("Expected a positive integer ID", 400);
  return Number(value);
}

async function prepare(input, transaction) {
  const m = initializeModels();
  const classId = positive(input.classId);
  const ids = [positive(input.term1ExamId), positive(input.term2ExamId)];
  if (input.supplementaryExamId != null) ids.push(positive(input.supplementaryExamId));
  const sources = await m.Exam.findAll({ where: { id: ids }, transaction, lock: true, order: [["id","ASC"]] });
  if (sources.length !== ids.length) fail("Select distinct existing exams");
  const exams = ids.map(id => sources.find(e => e.id === id));
  const selected = await m.Class.findByPk(classId, { transaction });
  if (!selected) fail("Class not found",404);
  const academicYearId = selected.academicYearId;
  const terms = await m.Term.findAll({ where: { academicYearId }, transaction });
  exams.forEach((exam,i) => {
    if (exam.academicYearId !== academicYearId || !exam.resultsPublished || exam.status !== "Published")
      fail("Every source must be published in the class academic year",409);
    if ((exam.examType === "Supplementary") !== (i === 2)) fail("Invalid supplementary exam selection");
    if (i < 2 && !terms.some(t => t.id === exam.termId && t.name === "Term " + (i+1)))
      fail("Select one exam from each term in order");
  });
  const where = { classId, examId: ids };
  const configs = await m.ExamSubject.findAll({ where: { ...where, isActive: true }, transaction });
  const summaries = await m.ResultSummary.findAll({ where, transaction });
  const marks = await m.StudentMark.findAll({ where, transaction });
  const scales = await m.GradingScale.findAll({ where: { programId: selected.programId, isActive: true },
    order: [["minimumPercentage","DESC"]], transaction });
  const subjects = await m.Subject.findAll({ where: { id: configs.map(c => c.subjectId) }, transaction });
  const names = new Map(subjects.map(s => [s.id,s.name]));
  const rows = calculateAnnual({ exams, configs, summaries, marks, scales, names });
  const students = await m.Student.findAll({ where: { id: rows.map(r => r.studentId) },
    attributes: ["id","fullName","admissionNo"], transaction });
  const roster = new Map(students.map(s => [s.id,s.toJSON()]));
  for (const row of rows) {
    row.student = roster.get(row.studentId);
    if (!row.student) fail("Student no longer exists");
  }
  const result = { academicYearId, classId, term1ExamId: ids[0], term2ExamId: ids[1],
    supplementaryExamId: ids[2] ?? null, snapshot: rows };
  return { ...result, previewHash: createHash("sha256").update(JSON.stringify(result)).digest("hex") };
}

const preview = input => sequelize.transaction(t => prepare(input,t));
const publish = (input, publishedBy) => sequelize.transaction(async transaction => {
  const { previewHash, ...result } = await prepare(input,transaction);
  if (input.previewHash !== previewHash) fail("Preview the current annual results before publishing",409);
  const activeKey = result.academicYearId + ":" + result.classId;
  return initializeModels().AnnualResult.create({ ...result, activeKey, publishedBy }, { transaction });
});

async function published(id, transaction) {
  const record = await initializeModels().AnnualResult.findByPk(positive(id), { transaction, lock: !!transaction });
  if (!record?.activeKey) fail("Published annual result not found",404);
  // MariaDB exposes JSON columns as text through the MySQL driver.
  if (typeof record.snapshot === "string") record.setDataValue("snapshot", JSON.parse(record.snapshot));
  return record;
}

const withdraw = (id, withdrawnBy) => sequelize.transaction(async transaction => {
  const result = await published(id, transaction);
  if (await initializeModels().AnnualPromotion.count({ where: { annualResultId: result.id }, transaction }))
    fail("Progression already processed for this annual result",409);
  await result.update({ activeKey: null, withdrawnBy, withdrawnAt: new Date() }, { transaction });
  return { id: result.id, withdrawn: true };
});
module.exports = { positive, preview, publish, published, withdraw };
