"use strict";

// Presentation only: values and department grouping come from absenceReport.
module.exports = function renderAbsenceReportPdf(doc, report) {
  const margin = 24;
  const width = doc.page.width - margin * 2;
  const bottom = () => doc.page.height - 44;
  const columns = [
    ["Student ID", .08], ["Student name", .18], ["Class", .08],
    ["Before break", .085], ["After break", .085], ["Selected\ndays", .065],
    ["Monthly\ndays", .065], ["Monthly absence history", .36],
  ];
  let y = margin;
  let page = 0;
  const text = value => value == null ? "Not recorded" : String(value);
  const write = (value, x, top, w, size = 7.5, bold = false, color = "#24354b") => {
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor(color)
      .text(text(value), x, top, { width: w, lineGap: 1 });
  };
  const footer = () => {
    write("Generated absence report | " + report.selectedDate, margin, doc.page.height - 33, width - 60, 7, false, "#758397");
    write("Page " + page, doc.page.width - margin - 55, doc.page.height - 33, 55, 7, false, "#758397");
  };
  const heading = (department, continued = false) => {
    page++;
    y = margin;
    write("HARGEISA TECHNICAL INSTITUTE", margin, y, width, 10, true, "#174b52");
    y += 17;
    write("Department absence report", margin, y, width * .58, 16, true, "#142c52");
    write(report.selectedDate, margin + width * .8, y + 3, width * .2, 10, true, "#174b52");
    y += 24;
    write(department.departmentName + (continued ? " | continued" : ""), margin, y, width, 10, true);
    y += 17;
    write("History: " + report.historyStart + " to " + report.historyEnd + "  |  Students in department: " + department.students.length, margin, y, width, 8, false, "#64748b");
    y += 15;
    write(report.formula || "One missed session = 0.5 day; both sessions = 1 day. Missing records are not absences.", margin, y, width, 7, false, "#64748b");
    y = doc.y + 10;
    doc.rect(margin, y, width, 27).fill("#173f50");
    let x = margin;
    columns.forEach(([label, fraction]) => { write(label, x + 5, y + 6, width * fraction - 10, 7, true, "#ffffff"); x += width * fraction; });
    y += 27;
  };
  const departments = report.departments.length ? report.departments : [{ departmentName: "All selected departments", students: [] }];
  for (const [departmentIndex, department] of departments.entries()) {
    if (departmentIndex) doc.addPage();
    heading(department);
    if (!department.students.length) {
      write("No recorded absences for the selected filters.", margin + 6, y + 12, width - 12, 9);
      footer();
      continue;
    }
    department.students.forEach((student, index) => {
      const history = student.history.map(entry => {
        const sessions = entry.sessions.map(session => session === "BeforeBreak" ? "Before" : session === "AfterBreak" ? "After" : session).join(" + ");
        return entry.date.slice(5) + ": " + sessions + " (" + text(entry.absentDays) + ")";
      }).join("; ");
      const values = [student.admissionNo || student.studentId, student.fullName, student.className,
        student.beforeBreak, student.afterBreak, student.selectedDateAbsentDays, student.monthlyAbsentDays,
        history || "No monthly absences"];
      doc.font("Helvetica").fontSize(7.5);
      const height = Math.max(25, ...values.map((value, i) =>
        doc.heightOfString(text(value), { width: width * columns[i][1] - 10, lineGap: 1 }) + 12));
      if (y + height > bottom()) { footer(); doc.addPage(); heading(department, true); }
      doc.rect(margin, y, width, height).fill(index % 2 ? "#f3f7f9" : "#ffffff");
      let x = margin;
      values.forEach((value, i) => {
        write(value, x + 5, y + 6, width * columns[i][1] - 10, 7.5, i === 6);
        x += width * columns[i][1];
      });
      doc.moveTo(margin, y + height).lineTo(margin + width, y + height).strokeColor("#dfe7ed").lineWidth(.35).stroke();
      y += height;
    });
    footer();
  }
};
