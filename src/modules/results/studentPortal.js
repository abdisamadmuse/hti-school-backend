const router = require("express").Router();
const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { initializeModels } = require("../../config/mysql");
const { protect, examManagerOnly } = require("../../middleware/authMiddleware");
const { isPublished } = require("./services/classPublication");

const digest = code => createHash("sha256").update(code).digest();
const attempts = new Map();
const windowMs = 60000;
function limit(req, res, next) {
  const now = Date.now();
  const key = req.ip;
  let bucket = attempts.get(key);
  if (!bucket || bucket.until <= now) {
    if (attempts.size >= 5000) {
      for (const [ip, value] of attempts) if (value.until <= now) attempts.delete(ip);
      if (attempts.size >= 5000) return res.status(429).json({message:"Please try again in a minute."});
    }
    bucket = { count: 0, until: now + windowMs };
    attempts.set(key, bucket);
  }
  if (++bucket.count > 30) return res.status(429).json({message:"Too many attempts. Try again in one minute."});
  next();
}

router.use((_req,res,next) => {
  res.set("Cache-Control","private, no-store");
  next();
});

router.post("/access/:id", protect, examManagerOnly, async (req,res) => {
  const m = initializeModels();
  const studentId = Number(req.params.id);
  if (!Number.isSafeInteger(studentId) || studentId < 1 || !await m.Student.findByPk(studentId))
    return res.status(404).json({message:"Student not found"});
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const code = Array.from(randomBytes(16), n => alphabet[n % 32]).join("");
  const expiresAt = new Date(Date.now() + 90 * 86400000);
  await m.ResultAccess.upsert({studentId, codeHash:digest(code).toString("hex"), expiresAt, issuedBy:req.user.id || req.user._id});
  res.json({code:code.match(/.{4}/g).join("-"),expiresAt});
});
router.delete("/access/:id", protect, examManagerOnly, async (req,res) => {
  const studentId = Number(req.params.id);
  if (!Number.isSafeInteger(studentId) || studentId < 1) return res.status(400).json({message:"Invalid student"});
  await initializeModels().ResultAccess.destroy({where:{studentId}});
  res.json({message:"Student portal access revoked."});
});

router.post("/lookup", limit, async (req,res) => {
  const m = initializeModels();
  const { admissionNo, code } = req.body || {};
  const local = req.app.get("env") === "development" &&
    ["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress) &&
    ["localhost","127.0.0.1","[::1]"].includes(req.hostname) &&
    !req.headers.forwarded && !req.headers["x-forwarded-for"] &&
    (!req.headers.origin || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):5173$/.test(req.headers.origin));
  const idOnly = local && code === undefined;
  const reject = () => res.status(403).json({message:idOnly ? "Check your admission number and try again." : "Check your admission number and private code."});
  if (typeof admissionNo !== "string" || !admissionNo.trim() || admissionNo.length>80) return reject();
  if (!idOnly && (typeof code !== "string" || code.length>40)) return reject();
  const student = await m.Student.findOne({where:{admissionNo:admissionNo.trim()},attributes:["id","admissionNo","fullName"]});
  if (!idOnly) {
    const key = code.toUpperCase().replace(/[\s-]/g,"");
    if (!/^[A-HJ-NP-Z2-9]{16}$/.test(key)) return reject();
    const access = await m.ResultAccess.findOne({where:{studentId:student?.id || 0}});
    const matches = timingSafeEqual(digest(key), Buffer.from(access?.codeHash || "0".repeat(64),"hex"));
    if (!matches || !access || new Date(access.expiresAt) <= new Date()) return reject();
  }
  if (!student) return reject();
  const summaries = await m.ResultSummary.findAll({where:{studentId:student.id},order:[["calculatedAt","DESC"]]});
  const exams = await m.Exam.findAll({where:{id:summaries.map(s=>s.examId)}});
  const results = [];
  for (const s of summaries) {
    const exam = exams.find(e=>e.id===s.examId);
    if (!isPublished(exam,s.classId)) continue;
    const scope = {examId:s.examId,classId:s.classId};
    const [year,term,group,marks,configs] = await Promise.all([
      m.AcademicYear.findByPk(s.academicYearId),m.Term.findByPk(s.termId),m.Class.findByPk(s.classId),
      m.StudentMark.findAll({where:{...scope,studentId:student.id}}),
      m.ExamSubject.findAll({where:{...scope,isActive:true},order:[["subjectId","ASC"]]})
    ]);
    const subjects = await m.Subject.findAll({where:{id:configs.map(c=>c.subjectId)},attributes:["id","name"]});
    results.push({
      exam:exam.name,year:year?.name,term:term?.name,group:group?.name,
      total:s.totalMarksObtained,maximum:s.totalMaximumMarks,percentage:s.averagePercentage,
      grade:s.grade,status:s.overallStatus,position:s.classPosition,
      subjects:configs.map(c=>{
        const mark=marks.find(r=>r.examSubjectId===c.id);
        return {name:subjects.find(sub=>sub.id===c.subjectId)?.name,
          examMark:mark?.theoryMark,hasPractical:c.hasPractical,hasMonthly:c.hasMonthlyAssessment,
          practical:c.hasPractical?mark?.practicalMark:undefined,monthly:c.hasMonthlyAssessment?mark?.monthlyAssessmentMark:undefined,
          total:mark?.totalMark,maximum:c.totalMaxMarks,percentage:mark?.percentage,grade:mark?.grade,status:mark?.resultStatus};
      })
    });
  }
  res.json({fullName:student.fullName,admissionNo:student.admissionNo,results});
});
router.use((err,req,res,next)=>{
  if (res.headersSent) return next(err);
  res.status(500).json({message:"The results service is temporarily unavailable."});
});
module.exports = router;
