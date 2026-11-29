import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { getCourseFlightTestCompletion, getCourseCompletionStatus } from '../src/utils/courseFlightTestCompletion.ts';

const source = ts.createSourceFile('StudentProfilePage.tsx', readFileSync(new URL('../src/components/Students/StudentProfilePage.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(['calculateCourseProgress', 'gradeScore', 'isGradeAtLeastTarget']);
const pieces = [];
for (const node of source.statements) {
  if (ts.isFunctionDeclaration(node) && names.has(node.name?.text)) pieces.push(node.getText(source));
  if (ts.isVariableStatement(node) && node.declarationList.declarations.some(d => ['GRADE_ORDER', 'matchLessonIndexByLabel'].includes(d.name.getText(source)))) pieces.push(node.getText(source));
}
assert.equal(pieces.length, 5);
const calculate = runInNewContext(ts.transpile(pieces.join('\n') + '\ncalculateCourseProgress;'), { getCourseFlightTestCompletion, getCourseCompletionStatus });
const course = {
  id: 'navigation',
  lessons: Array.from({ length: 8 }, (_, i) => ({ id: `lesson-${i}`, isFlightTest: i === 7 })),
  assessmentCriteria: Array.from({ length: 14 }, (_, i) => ({ id: `criterion-${i}`, passingGrade: 'C', gradingSystem: 'NC/S/C/-' })),
};
const records = Array.from({ length: 6 }, (_, i) => ({ courseId: course.id, lessonId: `lesson-${i}`, status: 'locked', criteriaGrades: Object.fromEntries(course.assessmentCriteria.map(c => [c.id, 'C'])) }));

test('actual student progress remains active when all criteria pass but the flight test is outstanding', () => {
  for (const rule of ['all_required_criteria', 'all_lessons_attempted', 'criteria_or_lessons']) {
    const result = calculate([course], records, rule)[0];
    assert.equal(result.isComplete, false);
    assert.equal(result.percentage, 88);
    assert.equal(result.criteriaProgress.every(c => c.isComplete), true);
  }
});

test('attempted, failed and draft tests cannot complete the course; a submitted pass can', () => {
  for (const [status, flightReviewResult, expected] of [['submitted', undefined, false], ['submitted', 'fail', false], ['draft', 'pass', false], ['submitted', 'pass', true], ['locked', 'pass', true]]) {
    const result = calculate([course], [...records, { courseId: course.id, lessonId: 'lesson-7', status, flightReviewResult }], 'all_required_criteria')[0];
    assert.equal(result.isComplete, expected);
    if (expected) assert.equal(result.percentage, 100);
  }
});

test('non-test courses still complete under their configured criteria rule', () => {
  const withoutTest = { ...course, lessons: course.lessons.filter(l => !l.isFlightTest) };
  assert.equal(calculate([withoutTest], records, 'all_required_criteria')[0].isComplete, true);
});
