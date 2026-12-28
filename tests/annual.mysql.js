// Run against a disposable local server. Refuses to reuse an existing schema.
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const env = process.env;
assert.equal(env.DB_NAME, "hti_annual_test");
assert.equal(env.DB_HOST, "127.0.0.1");
assert.ok(Number(env.DB_PORT) > 3306);
const { sequelize, initializeModels } = require("../src/config/mysql");
const app = require("../src/app");
let server;
async function run() {
  const conn = await require("mysql2/promise").createConnection({
    host: env.DB_HOST, port: Number(env.DB_PORT), user: env.DB_USER, password: env.DB_PASSWORD
  });
  try { await conn.query("CREATE DATABASE hti_annual_test"); } finally { await conn.end(); }
  const m = initializeModels();
  await sequelize.sync();
  const scope = { academicYearId: 1, classId: 1, departmentId: 1, programId: 1 };
  for (const role of ["ExamManager","Director"]) {
    await m.User.create({ fullName: role, role, password: "unused", phone: role });
  }
  await m.Class.create({ ...scope, name: "Class A" });
  await m.Student.create({ ...scope, admissionNo: "TEST-1", fullName: "Test student", gender: "Male",
    parentName: "Guardian", parentPhone: "123" });
  await m.Subject.create({ name: "Math", code: "M", subjectType: "General" });
  await m.GradingScale.bulkCreate([
    { programId: 1, name: "Fail", grade: "F", minimumPercentage: 0, maximumPercentage: 49.99, isPass: false },
    { programId: 1, name: "Pass", grade: "P", minimumPercentage: 50, maximumPercentage: 100, isPass: true }
  ]);
  for (const name of ["Term 1","Term 2"])
    await m.Term.create({ name, academicYearId: 1, startDate: new Date(), endDate: new Date() });
  server = app.listen(0,"127.0.0.1");
  await require("node:events").once(server,"listening");
  async function api(method,path,data,status=200,id=1) {
    const token = jwt.sign({ id },env.JWT_SECRET);
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/" + path, {
      method, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: JSON.stringify(data)
    });
    const body = await response.text();
    assert.equal(response.status,status,path + " " + body.slice(0,450));
    if (body.startsWith("%PDF")) return;
    return JSON.parse(body);
  }
  for (const [examId,score] of [[1,30],[2,50],[3,85]]) {
    const termId = Math.min(examId,2);
    await m.Exam.create({ name: "Exam " + examId, academicYearId: 1, termId,
      examType: examId === 3 ? "Supplementary" : "Final", status: "Open", createdBy: 1 });
    await m.ExamSubject.create({ ...scope, examId, subjectId: 1, theoryMaxMarks: 100, totalMaxMarks: 100, passMark: 50 });
    await api("POST","exam-marks/manual",{ examId, classId: 1, subjectId: 1,
      marks: [{ studentId: 1, theoryMark: score, markStatus: "Present" }] });
    await api("POST","results/calculate",{ examId,classId: 1 });
    const profile = await api("GET","results/student/1",undefined,200,2);
    assert.equal(profile.count,examId-1);
    await api("PATCH","exams/" + examId + "/publish",{});
  }
  await require("./departmentReview.mysql")(m,api);
  const input = { classId: 1, term1ExamId: 1, term2ExamId: 2 };
  const path = "results/annual/";
  await api("POST",path+"preview",input,403,2);
  const first = await api("POST",path+"preview",input);
  assert.equal(first.snapshot[0].averagePercentage,40);
  input.supplementaryExamId = 3;
  await api("POST",path+"publish",{ ...input, previewHash: first.previewHash },409);
  const preview = await api("POST",path+"preview",input);
  assert.equal(preview.snapshot[0].averagePercentage,50);
  const publish = () => api("POST",path+"publish",{ ...input, previewHash: preview.previewHash });
  const initial = await publish();
  await api("POST",path+"publish",{ ...input, previewHash: preview.previewHash },409);
  await api("PATCH",path+initial.id+"/unpublish",{});
  await api("PATCH","exams/1/unpublish",{});
  await api("POST",path+"preview",input,409);
  await api("PATCH","exams/1/publish",{});
  const annual = await publish();
  await api("PATCH","exams/1/unpublish",{},409);
  await api("GET",path+annual.id+"/student/1/pdf");
  assert.equal((await api("GET","exams/dashboard?examId=1")).classes[0].recorded,1);
  await m.PromotionRule.create({ sourceAcademicYearId: 1, destinationAcademicYearId: 2, programId: 1,
    departmentId: 1, fromClassId: 1, minimumAverage: 50, isFinalClass: true });
  const promotion = { annualResultId: annual.id, ruleId: 1 };
  await api("POST","promotions/preview",{ examId: 2, ruleId: 1 },409);
  const decisions = await api("POST","promotions/preview",promotion);
  assert.equal(decisions.data[0].recommendation,"Graduated");
  await api("POST","promotions/process",promotion,201);
  assert.equal((await m.Student.findByPk(1)).status,"Graduated");
  await api("PATCH",path+annual.id+"/unpublish",{},409);
  const history = await api("GET","promotions");
  assert.equal(history.data[0].annualResultId,annual.id);
  assert.equal(history.data[0].student.fullName,"Test student");
  assert.deepEqual(history.data[0].corrections,[]);
  await api("POST","subjects",{name:"Networking",code:"NET",subjectType:"Core",departmentId:1,
    theoryMaxMarks:70,hasMonthlyAssessment:true,monthlyAssessmentMaxMarks:30,passMark:50,isActive:true},201);
  const core = await m.Subject.findOne({where:{code:"NET"}});
  assert.equal(core.hasPractical,false);
  const draft = await m.Exam.create({ name:"Core test",academicYearId:1,termId:1,createdBy:1 });
  await api("POST","exams/"+draft.id+"/subjects",{classId:1,subjectId:core.id},201);
  const saved = await m.ExamSubject.findOne({where:{examId:draft.id}});
  assert.equal(Number(saved.totalMaxMarks),100);
  assert.equal(saved.hasPractical,false);
  await api("PUT","subjects/"+core.id,{hasPractical:true,theoryMaxMarks:40,practicalMaxMarks:30});
  assert.equal((await saved.reload()).hasPractical,false);
  await api("PUT","exam-subjects/"+saved.id,{hasPractical:true,theoryMaxMarks:40,practicalMaxMarks:30});
  assert.equal((await saved.reload()).hasPractical,true);
  await api("PUT","exam-subjects/"+saved.id,{hasPractical:false,theoryMaxMarks:70});
  assert.equal(Number((await saved.reload()).practicalMaxMarks),0);
  assert.equal(Number(saved.totalMaxMarks),100);
  console.log("Annual and Core assessment HTTP workflows passed");
}
run().catch(err => { console.error(err.message,err.stack); process.exitCode=1; })
  .finally(async () => { server?.close(); await sequelize.close(); });
