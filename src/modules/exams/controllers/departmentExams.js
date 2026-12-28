const { initializeModels } = require("../../../config/mysql");
const { departmentIds, id } = require("../../attendance/attendanceDomain");

// Shared exams are visible only through the head's own class assignments.
module.exports = async function departmentExams(req, res, next) {
  if (req.user.role !== "HeadDepartment") return res.status(403).json({ message: "Department head access required" });
  try {
    const allowed = departmentIds(req.user);
    const scope = { departmentId: allowed };
    for (const field of ["departmentId", "academicYearId", "id"]) {
      const value = req.query[field === "id" ? "classId" : field];
      if (value) scope[field] = id(value);
    }
    if (!allowed.length || (req.query.departmentId && !allowed.includes(scope.departmentId)))
      return res.status(403).json({ message: "Department outside your assignments" });
    const m = initializeModels();
    const classes = await m.Class.findAll({ where: scope, attributes: ["id","name","departmentId","academicYearId"] });
    const byClass = new Map(classes.map(c => [c.id,c]));
    const where = { classId: classes.map(c => c.id), departmentId: allowed, isActive: true };
    if (req.query.examId) where.examId = id(req.query.examId);
    const configs = await m.ExamSubject.findAll({ where });
    const exams = await m.Exam.findAll({ where: { id: [...new Set(configs.map(c => c.examId))] },
      attributes: ["id","name","academicYearId","termId","examType","status","startDate","endDate","resultsPublished"] });
    const byExam = new Map(exams.map(e => [e.id,e]));
    const subjects = await m.Subject.findAll({ where: { id: configs.map(c => c.subjectId) }, attributes: ["id","name","departmentId"] });
    const bySubject = new Map(subjects.map(s => [s.id,s]));
    const groups = new Map();
    for (const config of configs) {
      const exam = byExam.get(config.examId), group = byClass.get(config.classId);
      if (!exam || !group || group.departmentId !== config.departmentId || group.academicYearId !== exam.academicYearId) continue;
      const key = exam.id + "/" + group.id;
      const row = groups.get(key) || { departmentId: group.departmentId, classId: group.id, className: group.name, exam, subjects: [] };
      const subject = bySubject.get(config.subjectId);
      if (subject && (!subject.departmentId || subject.departmentId === group.departmentId))
        row.subjects.push({ name: subject.name, maximum: config.totalMaxMarks, passMark: config.passMark });
      groups.set(key,row);
    }
    if (req.query.examId && req.query.classId) {
      const row = groups.get(where.examId + "/" + scope.id);
      if (!row) return res.status(403).json({ message: "Exam unavailable for this class" });
      if (row.exam.status === "Published" && row.exam.resultsPublished) {
        const results = await m.ResultSummary.findAll({
          where: { examId: row.exam.id, classId: row.classId, academicYearId: row.exam.academicYearId },
          attributes: ["studentId","averagePercentage","grade","classPosition","overallStatus"],
          order: [["classPosition","ASC"]], raw: true });
        const students = await m.Student.findAll({ where: { id: results.map(r => r.studentId), departmentId: row.departmentId },
          attributes: ["id","fullName","admissionNo"] });
        const names = new Map(students.map(s => [s.id,s]));
        row.results = results.filter(r => names.has(r.studentId)).map(r => ({ ...r, student: names.get(r.studentId) }));
      }
    }
    res.json({ data: [...groups.values()] });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ message: error.message });
    next(error);
  }
};
