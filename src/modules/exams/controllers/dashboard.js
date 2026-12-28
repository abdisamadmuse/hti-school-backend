const { initializeModels } = require("../../../config/mysql");

function summarize(configs, students, marks, summaries) {
  const entered = new Set(marks.filter(m => ["Pass", "Fail", "Absent", "Exempted"].includes(m.resultStatus))
    .map(m => [m.classId, m.studentId, m.subjectId].join(":")));
  const results = new Map(summaries.map(s => [s.classId + ":" + s.studentId, s]));
  const classes = [...new Set(configs.map(c => c.classId))].map(classId => {
    const subjects = configs.filter(c => c.classId === classId);
    const roster = students.filter(s => s.classId === classId);
    const expected = subjects.length * roster.length;
    let recorded = 0, passed = 0, failed = 0;
    for (const student of roster) {
      for (const subject of subjects)
        if (entered.has([classId, student.id, subject.subjectId].join(":"))) recorded++;
      const result = results.get(classId + ":" + student.id);
      if (result?.overallStatus === "Pass") passed++;
      if (result?.overallStatus === "Fail") failed++;
    }
    return { classId, departmentId: subjects[0].departmentId, students: roster.length,
      expected, recorded, missing: expected - recorded, passed, failed,
      incomplete: roster.length - passed - failed,
      passRate: passed + failed ? Number((100 * passed / (passed + failed)).toFixed(2)) : null };
  });
  return classes;
}

module.exports = async (req, res, next) => {
  try {
    const { academicYearId, examId } = req.query;
    for (const id of [academicYearId, examId])
      if (id !== undefined && (typeof id !== "string" || !/^[1-9]\d*$/.test(id)))
        return res.status(400).json({ message: "Expected positive integer IDs" });
    const m = initializeModels();
    const exams = await m.Exam.findAll({ where: academicYearId ? { academicYearId } : {},
      attributes: ["id", "name", "academicYearId", "termId", "status"], order: [["id", "DESC"]] });
    const counts = { total: exams.length, Draft: 0, Open: 0, Published: 0, Closed: 0 };
    for (const exam of exams) counts[exam.status]++;
    if (!examId) return res.json({ counts, exams });
    const exam = exams.find(item => item.id === Number(examId));
    if (!exam) return res.status(404).json({ message: "Exam not found" });
    const [configs, marks, summaries] = await Promise.all([
      m.ExamSubject.findAll({ where: { examId, isActive: true } }),
      m.StudentMark.findAll({ where: { examId }, attributes: ["classId", "studentId", "subjectId", "resultStatus"] }),
      m.ResultSummary.findAll({ where: { examId } }),
    ]);
    let students = exam.status === "Published"
      ? summaries.map(s => ({ id: s.studentId, classId: s.classId }))
      : await m.Student.findAll({ where: { academicYearId: exam.academicYearId, status: "Active", isActive: true },
        attributes: ["id", "classId"] });
    if (exam.status === "Open") {
      const locked = require("../../results/services/classPublication").publishedIds(exam);
      students = students.filter(s => !locked.includes(s.classId)).concat(
        summaries.filter(s=>locked.includes(s.classId)).map(s=>({id:s.studentId,classId:s.classId})));
    }
    const classes = summarize(configs, students, marks, summaries);
    const departments = new Map();
    for (const row of classes) {
      const item = departments.get(row.departmentId) || { departmentId: row.departmentId, passed: 0, failed: 0, missing: 0 };
      item.passed += row.passed;
      item.failed += row.failed;
      item.missing += row.missing;
      departments.set(item.departmentId, item);
    }
    const topStudents = summaries.filter(row => row.averagePercentage != null)
      .sort((a,b) => b.averagePercentage - a.averagePercentage || a.studentId - b.studentId)
      .slice(0,10).map(({ studentId,classId,averagePercentage }) => ({ studentId,classId,averagePercentage }));
    res.json({ counts, exam, classes, departments: [...departments.values()], topStudents });
  } catch (error) { next(error); }
};
module.exports.summarize = summarize;
