const express = require("express");
const {
  downloadClassResultExcel,
  downloadStudentReportCard,
  getSubjectAnalysis,
  getDepartmentAnalysis,
} = require("../controllers/reportController");
const { protect, authorize } = require("../../../middleware/authMiddleware");

const router = express.Router();
router.use(protect);
router.use(authorize("SuperAdmin", "Director", "DeputyDirector", "StudentAffairs", "ExamManager", "HeadDepartment"));
const publishedOnly = require("../../results/routes/publishedOnly");
router.get("/class/:classId/excel", publishedOnly, downloadClassResultExcel);
router.get("/student/:studentId/pdf", publishedOnly, downloadStudentReportCard);
router.get("/subject/:subjectId/analysis", publishedOnly, getSubjectAnalysis);
router.get("/department/:departmentId/analysis", publishedOnly, getDepartmentAnalysis);

module.exports = router;
