const router = require("express").Router();
const PDFDocument = require("pdfkit");
const { initializeModels } = require("../../../config/mysql");
const service = require("../services/annualService");

const handle = action => async (req,res,next) => {
  try {
    const result = await action(req,res);
    if (result !== undefined && !res.headersSent) res.json(result);
  } catch (error) {
    if (res.headersSent) return next(error);
    if (error.name === "SequelizeUniqueConstraintError")
      return res.status(409).json({ message: "Withdraw the current annual result before replacing it" });
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};

router.post("/preview", handle(req => service.preview(req.body || {})));
router.post("/publish", handle(req => service.publish(req.body || {}, req.user._id)));
router.patch("/:id/unpublish", handle(req => service.withdraw(req.params.id, req.user._id)));
router.get("/", handle(req => {
  const where = { withdrawnAt: null };
  for (const field of ["classId","academicYearId"])
    if (req.query[field] !== undefined) where[field] = service.positive(req.query[field]);
  return initializeModels().AnnualResult.findAll({ where, attributes: { exclude: ["snapshot"] }, order: [["id","DESC"]] });
}));
router.get("/:id", handle(req => service.published(req.params.id)));
router.get("/:id/student/:studentId/pdf", handle(async (req,res) => {
  const result = await service.published(req.params.id);
  const studentId = service.positive(req.params.studentId);
  const row = result.snapshot.find(r => r.studentId === studentId);
  if (!row) return res.status(404).json({ message: "Student not in this annual result" });
  const m = initializeModels();
  const year = await m.AcademicYear.findByPk(result.academicYearId);
  const group = await m.Class.findByPk(result.classId);
  const pdf = new PDFDocument({ margin: 45 });
  res.type("application/pdf");
  pdf.pipe(res);
  pdf.fontSize(18).text("HTI Annual Report   " + (year?.name || result.academicYearId));
  pdf.moveDown().fontSize(12).text([row.student.fullName,row.student.admissionNo,group?.name].join("   |   "));
  pdf.moveDown().text("All marks are percentages. A dash indicates no score.");
  for (const s of row.subjects) {
    if (pdf.y > 680) pdf.addPage();
    pdf.moveDown().fontSize(12).text(s.name + "   " + s.status + "   " + (s.grade || ""));
    pdf.fontSize(10).text(["Term 1","Term 2","Original","Retake","Final"].map((label,i) =>
      label + "  " + ([...s.terms,s.original,s.supplementary,s.percentage][i] ?? "-")).join("     "));
  }
  pdf.moveDown().fontSize(13).text("Average " + row.averagePercentage + "%    Grade " + row.grade +
    "    Position " + row.classPosition + "    " + row.overallStatus);
  pdf.end();
}));
module.exports = router;
