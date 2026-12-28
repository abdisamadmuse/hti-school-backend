const fail = (message, status = 422) => { throw Object.assign(new Error(message), { status }); };
const round = n => Math.round((n + 1e-10) * 100) / 100;
const key = item => [item.examId, item.studentId, item.subjectId].join(":");

function calculateAnnual({ exams, configs, summaries, marks, scales, names }) {
  const [first, second, retake] = exams;
  const subjects = exams.map(e => new Map(configs.filter(c => c.examId === e.id).map(c => [c.subjectId, c])));
  const rosters = exams.map(e => new Map(summaries.filter(s => s.examId === e.id).map(s => [s.studentId, s])));
  const scores = new Map(marks.map(m => [key(m), m]));
  const grade = value => {
    const scale = scales.find(s => value >= Number(s.minimumPercentage) && value <= Number(s.maximumPercentage));
    if (!scale) fail("No active grade covers " + value + "%");
    return scale;
  };
  if (!rosters[0].size || rosters[0].size !== rosters[1].size) fail("Term student lists differ or are empty");
  if (!subjects[0].size || subjects[0].size !== subjects[1].size) fail("Term subject lists differ or are empty");
  const ids = [...subjects[0].keys()].sort((a,b) => a-b);
  for (const id of ids) {
    const a = subjects[0].get(id), b = subjects[1].get(id);
    if (!b || !(a.totalMaxMarks > 0 && b.totalMaxMarks > 0)) fail("Check term configuration for subject " + id);
    if (Math.abs(a.passMark * b.totalMaxMarks - b.passMark * a.totalMaxMarks) > 1e-7)
      fail("Pass thresholds differ for subject " + id);
  }
  const rows = [];
  let attempts = 0;
  for (const [studentId, summary] of rosters[0]) {
    const end = rosters[1].get(studentId);
    if (!end || [summary,end].some(s => s.overallStatus === "Incomplete" || s.subjectsMissing > 0))
      fail("Missing or incomplete term for student " + studentId);
    const totals = [0,0], maxima = [0,0];
    const subjectsTaken = [];
    for (const subjectId of ids) {
      const configs = subjects.map(map => map.get(subjectId));
      const threshold = 100 * configs[0].passMark / configs[0].totalMaxMarks;
      const read = (exam, i) => {
        const mark = scores.get(key({ examId: exam.id, studentId, subjectId }));
        if (mark?.resultStatus === "Exempted") return null;
        if (!mark || !["Pass","Fail","Absent"].includes(mark.resultStatus))
          fail("Missing mark for student " + studentId + ", subject " + subjectId);
        const max = Number(configs[i].totalMaxMarks);
        const value = mark.resultStatus === "Absent" ? 0 : Number(mark.totalMark);
        if (!(max > 0 && value >= 0 && value <= max) || (mark.totalMark == null && mark.resultStatus !== "Absent"))
          fail("Invalid total for mark " + mark.id);
        return 100 * value / max;
      };
      const terms = [first,second].map(read);
      const included = terms.filter(n => n !== null);
      const base = included.length ? included.reduce((a,b) => a+b, 0) / included.length : null;
      const eligible = base !== null && base + 1e-9 < threshold;
      let supplementary = null;
      if (eligible && retake && configs[2] && rosters[2].has(studentId)) {
        supplementary = read(retake, 2);
        if (supplementary !== null) attempts++;
      }
      const credit = supplementary === null ? base : Math.max(base, Math.min(supplementary, threshold));
      // Split any improvement across assessed terms in proportion to remaining
      // marks, so even unequal term maxima cannot turn a better retake into a loss.
      const recovery = credit > base ? (credit - base) / (100 - base) : 0;
      terms.forEach((score,i) => {
        if (score === null) return;
        const max = Number(configs[i].totalMaxMarks);
        totals[i] += (score + (100 - score) * recovery) * max / 100;
        maxima[i] += max;
      });
      subjectsTaken.push({ subjectId, name: names.get(subjectId), terms: terms.map(n => n === null ? null : round(n)),
        original: base === null ? null : round(base), threshold: round(threshold), eligible,
        supplementary: supplementary === null ? null : round(supplementary),
        percentage: credit === null ? null : round(credit), grade: credit === null ? null : grade(round(credit)).grade,
        status: credit === null ? "Exempted" : credit + 1e-9 >= threshold ? "Pass" : "Fail" });
    }
    if (maxima.includes(0)) fail("No assessed subjects in a term for student " + studentId);
    const averagePercentage = round(50 * (totals[0]/maxima[0] + totals[1]/maxima[1]));
    const overall = grade(averagePercentage);
    const subjectsFailed = subjectsTaken.filter(s => s.status === "Fail").length;
    rows.push({ studentId, term2SummaryId: end.id, subjects: subjectsTaken, subjectsFailed, averagePercentage,
      grade: overall.grade, overallStatus: !subjectsFailed && overall.isPass ? "Pass" : "Fail" });
  }
  if (retake && !attempts) fail("No eligible supplementary marks found");
  rows.sort((a,b) => b.averagePercentage - a.averagePercentage || a.studentId - b.studentId);
  rows.forEach((row,i) => {
    row.classPosition = i && rows[i-1].averagePercentage === row.averagePercentage ? rows[i-1].classPosition : i+1;
  });
  return rows;
}
module.exports = { calculateAnnual, fail };
