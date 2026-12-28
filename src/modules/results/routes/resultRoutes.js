const express = require("express");
const {
  calculateResults,
  getClassResults,
  getStudentResults,
} = require("../controllers/resultController");
const { protect, authorize, examManagerOnly } = require("../../../middleware/authMiddleware");

const router = express.Router();

router.use(protect);
router.get("/student/:studentId", getStudentResults);
router.use("/annual", examManagerOnly, require("./annualRoutes"));
router.post("/calculate", examManagerOnly, calculateResults);
router.get("/class/:classId", authorize("SuperAdmin", "ExamManager", "HeadDepartment"), require("./publishedOnly"), getClassResults);

module.exports = router;
