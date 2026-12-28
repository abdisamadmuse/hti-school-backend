// Uses the isolated annual HTTP fixture after publication, before progression.
const assert = require("node:assert/strict");
module.exports = async (m, api) => {
  await m.Department.bulkCreate([{ name:"IT",code:"IT" },{ name:"Electrical",code:"EE" }]);
  const head = await m.User.create({ fullName:"Reviewer",role:"HeadDepartment",departmentIds:[1],phone:"head",password:"unused" });
  const get = (path,status=200)=>api("GET",path,undefined,status,head.id);
  const group = await m.Class.create({name:"Other",academicYearId:1,departmentId:2,programId:1});
  const other = await m.Student.create({ fullName:"Other student",academicYearId:1,departmentId:2,classId:group.id,programId:1,
    admissionNo:"OTHER",gender:"Female",parentName:"Other",parentPhone:"456" });
  for(const [studentId,departmentId,classId] of [[1,1,1],[other.id,2,group.id]]) {
    await m.DisciplineRecord.create({ studentId,departmentId,classId,academicYearId:1,reportedBy:1,incidentDate:new Date(),
      category:"Late",description:"Late arrival" });
  }
  const open = await m.Exam.create({name:"Shared exam",termId:1,academicYearId:1,status:"Open",createdBy:1});
  for(const [classId,departmentId] of [[1,1],[group.id,2]])
    await m.ExamSubject.create({examId:open.id,classId,departmentId,subjectId:1,theoryMaxMarks:100,totalMaxMarks:100,passMark:50});
  const unpublished = await get("department-exams?examId="+open.id+"&classId=1");
  assert.equal(unpublished.data[0].results,undefined);
  const students = await get("students?limit=1");
  assert.equal(students.total,1);
  assert.equal(students.summary.female,0);
  assert.equal(students.data[0].id,1);
  await get("students/"+other.id,403);
  await get("students?departmentId=2",403);
  const incidents = await get("discipline");
  assert.deepEqual(incidents.data.map(r=>r.studentId),[1]);
  assert.equal((await get("discipline/student/"+other.id)).count,0);
  const exams = await get("department-exams");
  assert.deepEqual(exams.data.map(row=>row.classId),[1,1,1,1]);
  const detail = await get("department-exams?examId=1&classId=1");
  assert.equal(detail.data[0].results[0].student.admissionNo,"TEST-1");
  await get("department-exams?examId="+open.id+"&classId="+group.id,403);
  await get("exam-marks/entry-sheet",403);
  const daily = await get("attendance/daily/scopes?academicYearId=1");
  assert.ok(daily.data.length && daily.data.every(row=>row.departmentId===1));
  await get("attendance/class/"+group.id,403);
  for(const path of ["students/1","exams/1","attendance/daily/mark","discipline/1"])
    for(const method of ["POST","PUT","DELETE","PATCH"])await api(method,path,{},403,head.id);
  await head.update({departmentIds:[1,2]});
  assert.equal((await get("students?limit=1")).total,2);
  await head.update({departmentIds:[]});
  await get("department-exams",403);
  console.log("Department read-only checks passed");
};
