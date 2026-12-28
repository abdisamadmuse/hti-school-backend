# Official annual results

Run the backend normally against a staging copy first. The existing Sequelize startup sync creates two new tables, `annualresults` and `annualpromotions`. No historical import, backfill or change to temporary results is required. The database user needs permission to create these tables and their indexes.

## Staff workflow

Use a SuperAdmin or ExamManager bearer token. Keep the source exams and their class IDs for the entire workflow.

1. Calculate and publish a regular exam for Term 1 and another for Term 2. Use the same academic year, class, students and active subjects. Both terms must use the same pass percentage per subject. Resolve mismatches before proceeding.
2. Send the annual request below to `POST /api/results/annual/preview`. The response includes a ranked `snapshot` and a `previewHash`. Review each student's subjects. The `eligible` field is based on the original annual score.
3. For retakes, create an exam of type `Supplementary` in the same academic year. Configure the affected subjects. Use the existing marks workflow and mark nonparticipants as Exempted. Calculate and publish the retake exam. Add its ID as `supplementaryExamId` and preview again.
4. Send the same request plus the returned `previewHash` to `POST /api/results/annual/publish`. A changed calculation requires a fresh preview. Each class can have one active publication per academic year.
5. Use the published ID as `annualResultId` with `ruleId` in `POST /api/promotions/preview`. Review recommendations before staff submit `POST /api/promotions/process` with the same IDs and any permitted decisions. Publication alone never changes enrolment. Promotion history includes the annual ID. The legacy exam and summary fields identify the second term for traceability.

```json
{ "classId": 5, "term1ExamId": 11, "term2ExamId": 19 }
```

## Calculations

Each term contributes 50% of the overall percentage. Within a term, subjects retain their configured maximum-mark weighting. Annual subject percentages use the mean of the assessed term percentages. Absence counts as zero. Exemptions remove the corresponding component. A student needs assessed marks in both terms. The program grading scale must cover the marks. Passing requires every assessed subject to pass and a passing overall grade.

Retakes can improve failed subjects up to the original pass threshold. A lower retake score cannot reduce existing credit. The improvement is distributed across assessed terms in proportion to the points still available on each percentage scale. Original exam marks remain unchanged.

## Review and corrections

| Request | Purpose |
| --- | --- |
| GET /api/exams/dashboard | Exam counts and exam list. Optional academicYearId and examId select year and detailed statistics. |
| GET /api/results/annual | Published classes. Optional academicYearId and classId filters. |
| GET /api/results/annual/:id | Ranked results with original, supplementary and credited marks. |
| GET /api/results/annual/:id/student/:studentId/pdf | Download the annual report card. |
| PATCH /api/results/annual/:id/unpublish | Withdraw before correcting a source exam or adding a retake. |

Withdraw all dependent annual publications before reopening a source exam. Recalculate and publish the corrected term, then preview and publish a new annual version. Withdrawn versions remain stored. Once progression has been processed, withdrawal is blocked. The existing promotion correction workflow can correct progression decisions only.

## Verification

Run `npm test` from the backend directory. The separate `node tests/annual.mysql.js` test requires a disposable local MySQL-compatible server on 127.0.0.1 with DB_PORT above 3306. Supply DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, JWT_SECRET and DB_NAME=hti_annual_test. It creates a new schema and refuses to reuse an existing one. Discard the test instance after the run.
