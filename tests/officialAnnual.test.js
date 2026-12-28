const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateAnnual } = require("../src/modules/results/services/annualCalculation");
const { summarize } = require("../src/modules/exams/controllers/dashboard");

function sample(values) {
  const exams = values.map((_,i) => ({ id: i+1 }));
  const configs = [], marks = [], summaries = [];
  for (const [i,subjects] of values.entries()) {
    const examId = i+1;
    summaries.push({ id: examId, examId, studentId: 1 });
    subjects.forEach((value,subjectId) => {
      configs.push({ examId, subjectId, totalMaxMarks: 100, passMark: 50 });
      marks.push({ examId, studentId: 1, subjectId, totalMark: typeof value === "number" ? value : null,
        resultStatus: typeof value === "string" ? value : value >= 50 ? "Pass" : "Fail" });
    });
  }
  return { exams, configs, marks, summaries, names: new Map(), scales: [
    { minimumPercentage: 0, maximumPercentage: 49.99, grade: "F", isPass: false },
    { minimumPercentage: 50, maximumPercentage: 100, grade: "P", isPass: true }
  ] };
}

test("both terms have equal weight despite unequal maximum marks", () => {
  const input = sample([[20],[180]]);
  Object.assign(input.configs[1], { totalMaxMarks: 200, passMark: 100 });
  assert.equal(calculateAnnual(input)[0].averagePercentage,55);
});
test("a single failed annual subject blocks a high overall average", () => {
  const row = calculateAnnual(sample([[100,40],[100,45]]))[0];
  assert.equal(row.overallStatus,"Fail");
  assert.equal(row.averagePercentage,71.25);
});
test("retakes improve failed subjects only, never reduce existing credit and stop at the pass mark", () => {
  const row = calculateAnnual(sample([[80,25,30],[80,45,40],[95,89,20]]))[0];
  assert.deepEqual(row.subjects.map(s => s.percentage),[80,50,35]);
  assert.deepEqual(row.subjects.map(s => s.supplementary),[null,89,20]);
  assert.equal(row.subjectsFailed,1);
});
test("absence contributes zero, exemptions exclude marks", () => {
  const row = calculateAnnual(sample([["Absent",80,"Exempted"],[80,80,"Exempted"]]))[0];
  assert.equal(row.averagePercentage,60);
  assert.equal(row.subjects[2].status,"Exempted");
  assert.equal(row.subjectsFailed,1);
});
test("missing, mismatched or ungradeable inputs cannot publish", () => {
  const input = sample([[40],[50]]);
  input.configs[1].passMark = 55;
  assert.throws(() => calculateAnnual(input),/thresholds/);
  input.configs[1].passMark = 50;
  input.scales = [];
  assert.throws(() => calculateAnnual(input),/grade/);
  input.marks.pop();
  assert.throws(() => calculateAnnual(input),/Missing mark/);
  input.summaries.pop();
  assert.throws(() => calculateAnnual(input),/student lists/);
});
test("equal averages share class position", () => {
  const input = sample([[75],[75]]);
  for (const studentId of [2,3]) {
    input.summaries.push(...input.summaries.slice(0,2).map(s => ({ ...s, studentId })));
    input.marks.push(...input.marks.slice(0,2).map(s => ({ ...s, studentId, totalMark: studentId === 2 ? 75 : 60 })));
  }
  assert.deepEqual(calculateAnnual(input).map(r => r.classPosition),[1,1,3]);
});
test("dashboard counts recorded absences and ignores obsolete roster marks", () => {
  const config = { classId: 1, subjectId: 4 };
  const [row] = summarize([config],[{ id: 1,classId: 1 },{ id: 2,classId: 1 }],
    [1,3].map(studentId => ({ ...config, studentId,resultStatus:"Absent" })),[]);
  assert.equal(row.recorded,1);
  assert.equal(row.missing,1);
  assert.equal(row.passRate,null);
});
