const Exam = require("../models/Exam");
const AcademicYear = require("../../academicYears/models/AcademicYear");
const Term = require("../../terms/models/Term");

const ALLOWED_STATUSES = ["Draft", "Open", "Published", "Closed"];
const STATUS_TRANSITIONS = {
  Draft: ["Open"],
  Open: ["Draft", "Published", "Closed"],
  Published: ["Open", "Closed"],
  Closed: ["Open"],
};

const populateExam = (query) =>
  query
    .populate("academicYearId")
    .populate("termId")
    .populate({ path: "createdBy", select: "-password" });

const getFilters = (query) => {
  const filters = {};
  ["academicYearId", "termId", "examType", "status"].forEach((field) => {
    if (query[field] !== undefined && query[field] !== "") {
      filters[field] = query[field];
    }
  });
  return filters;
};

const validateReferences = async (data, currentExam = null) => {
  const academicYearId = data.academicYearId || currentExam?.academicYearId;
  const termId = data.termId || currentExam?.termId;

  if (!academicYearId) {
    const error = new Error("academicYearId is required");
    error.status = 400;
    throw error;
  }
  if (!termId) {
    const error = new Error("termId is required");
    error.status = 400;
    throw error;
  }

  const [academicYear, term] = await Promise.all([
    AcademicYear.findById(academicYearId),
    Term.findById(termId),
  ]);

  if (!academicYear) {
    const error = new Error("Academic year not found");
    error.status = 400;
    throw error;
  }
  if (!term) {
    const error = new Error("Term not found");
    error.status = 400;
    throw error;
  }
  if (Number(term.academicYearId) !== Number(academicYearId)) {
    const error = new Error("The selected term does not belong to the selected academic year");
    error.status = 400;
    throw error;
  }
};

const handleError = (res, error) => {
  if (error.name === "SequelizeUniqueConstraintError") {
    return res.status(409).json({
      message: "An exam with this name already exists for the selected academic year and term",
    });
  }
  if (error.name === "SequelizeValidationError") {
    return res.status(400).json({
      message: error.errors?.[0]?.message || error.message,
    });
  }
  return res.status(error.status || 500).json({ message: error.message });
};

exports.createExam = async (req, res) => {
  try {
    await validateReferences(req.body);
    const exam = await Exam.create({
      ...req.body,
      status: "Draft",
      resultsPublished: false, publishedClassIds: [],
      createdBy: req.user._id,
    });
    const populated = await populateExam(Exam.findById(exam._id));

    res.status(201).json({
      message: "Exam created successfully",
      data: populated,
    });
  } catch (error) {
    handleError(res, error);
  }
};

exports.getExams = async (req, res) => {
  try {
    const exams = await populateExam(
      Exam.find(getFilters(req.query)).sort({ createdAt: -1 })
    );
    res.status(200).json({ count: exams.length, data: exams });
  } catch (error) {
    handleError(res, error);
  }
};

exports.getExamById = async (req, res) => {
  try {
    const exam = await populateExam(Exam.findById(req.params.id));
    if (!exam) {
      return res.status(404).json({ message: "Exam not found" });
    }
    res.status(200).json({ data: exam });
  } catch (error) {
    handleError(res, error);
  }
};

exports.updateExam = async (req, res) => {
  try {
    const currentExam = await Exam.findById(req.params.id);
    if (!currentExam) {
      return res.status(404).json({ message: "Exam not found" });
    }
    if (currentExam.status !== "Draft") {
      return res.status(409).json({
        message: "Only draft exams can be edited. Change the exam status to Draft first",
      });
    }

    const protectedFields = ["status", "resultsPublished", "publishedClassIds", "createdBy"];
    const updateData = Object.fromEntries(
      Object.entries(req.body).filter(([key]) => !protectedFields.includes(key))
    );
    await validateReferences(updateData, currentExam);

    const exam = await populateExam(
      Exam.findByIdAndUpdate(req.params.id, updateData)
    );
    res.status(200).json({
      message: "Exam updated successfully",
      data: exam,
    });
  } catch (error) {
    handleError(res, error);
  }
};

exports.updateExamStatus = async (req, res) => {
  try {
    const { status } = req.body;
    if (status === "Published") {
      return res.status(400).json({
        message: "Use the dedicated /api/exams/:examId/publish endpoint so result completeness can be checked",
      });
    }
    if (!ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({
        message: `status must be one of: ${ALLOWED_STATUSES.join(", ")}`,
      });
    }

    const currentExam = await Exam.findById(req.params.id);
    if (!currentExam) {
      return res.status(404).json({ message: "Exam not found" });
    }
    if (currentExam.status === status) {
      return res.status(200).json({
        message: `Exam is already ${status}`,
        data: await populateExam(Exam.findById(req.params.id)),
      });
    }
    if (!STATUS_TRANSITIONS[currentExam.status]?.includes(status)) {
      return res.status(409).json({
        message: `Exam status cannot change directly from ${currentExam.status} to ${status}`,
      });
    }

    if (currentExam.publishedClassIds?.length) return res.status(409).json({message:"Unpublish all classes before changing exam status"});
    if (currentExam.status === "Published") return res.status(409).json({ message: "Use the dedicated unpublish endpoint before changing a published exam" });
    if (status === "Open" && currentExam.status === "Draft") {
      const configs = await require("../../examSubjects/models/ExamSubject").find({ examId: req.params.id, isActive: true });
      if (!configs.length) return res.status(409).json({ message: "Prepare at least one active subject before opening the exam" });
      const { configuration } = require("../../examMarks/services/assessment");
      for (const config of configs) configuration(config);
    }
    const {sequelize, initializeModels} = require("../../../config/mysql");
    await sequelize.transaction(async transaction => {
      const locked = await initializeModels().Exam.findByPk(req.params.id, {transaction,lock:true});
      if (!locked || locked.status !== currentExam.status || locked.publishedClassIds?.length)
        throw Object.assign(new Error("Exam status changed. Refresh the page."),{status:409});
      await locked.update({status,resultsPublished:false},{transaction});
    });
    const exam = await populateExam(Exam.findById(req.params.id));
    res.status(200).json({
      message: `Exam status changed to ${status}`,
      data: exam,
    });
  } catch (error) {
    handleError(res, error);
  }
};

exports.deleteExam = async (req, res) => {
  try {
    const currentExam = await Exam.findById(req.params.id);
    if (!currentExam) {
      return res.status(404).json({ message: "Exam not found" });
    }
    if (currentExam.status !== "Draft") {
      return res.status(409).json({
        message: "Only draft exams can be deleted",
      });
    }

    await Exam.findByIdAndDelete(req.params.id);
    res.status(200).json({ message: "Exam deleted successfully" });
  } catch (error) {
    handleError(res, error);
  }
};

exports.getReadiness = async (req, res) => {
  try {
    const { validatePublication } = require("../../results/services/resultPublicationService");
    const { exam, classIds, errors } = await validatePublication(req.params.examId);
    res.status(200).json({ data: { examId: exam.id, status: exam.status, readyToPublish: errors.length === 0, classes: classIds.length, errors } });
  } catch (error) { handleError(res, error); }
};
