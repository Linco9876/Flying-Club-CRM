import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

function load(path) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  runInNewContext(code, { exports, require: name => load(resolve(dirname(path), `${name}.ts`)) });
  return exports;
}
const readiness = load(resolve('src/utils/trainingReadiness.ts'));
const rules = load(resolve('src/utils/trainingSettingsRules.ts'));
const lesson = { id: 'lesson', name: 'Circuits', passMarks: { handling: 'S' }, passMarkRepeatRequirements: { handling: true } };
const nextLesson = { id: 'next', name: 'First solo' };
const course = { id: 'any-course', twoOccasionCompetencyRuleEnabled: true, assessmentCriteria: [{ id: 'handling', name: 'Handling', gradingSystem: 'NC/S/C' }], lessons: [lesson, nextLesson] };

for (const grade of ['-', 'NC', 'S']) {
  test(`instructor can progress with ${grade} while missing grade evidence is retained`, () => {
    const grades = { handling: grade };
    const input = { course, records: [], studentId: 'student', lesson, nextLesson, currentRecordGrades: grades };
    for (const check of [readiness.getConsecutivePassReadiness, readiness.getTwoOccasionReadiness]) {
      const blocked = check(input);
      const approved = check({ ...input, instructorProgressionApproved: true });
      assert.equal(blocked.blocked, true);
      assert.equal(approved.blocked, false);
      assert.deepEqual(approved.missing, blocked.missing);
    }
    assert.equal(grades.handling, grade);
  });
}

function expression(path, name) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let result;
  const visit = node => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) result = node.initializer.getText(source);
    ts.forEachChild(node, visit);
  };
  visit(source); assert.ok(result); return result;
}
const evaluate = (code, globals) => runInNewContext(ts.transpile(`(${code})`), globals);
const formPath = 'src/components/Training/OutstandingRecordsTab.tsx';

test('progression checkbox is hidden for automatic recommendations but retains editable overrides', () => {
  const code = expression(formPath, 'showProceedToNextLesson');
  const automatic = {
    canProceedWithCarryForward: true, proceedWithCarryForward: false,
    lessonWillProceed: true, consecutivePassReadiness: { blocked: false },
    twoOccasionReadiness: { blocked: false },
  };
  assert.equal(evaluate(code, automatic), false);
  assert.equal(evaluate(code, { ...automatic, lessonWillProceed: false }), true);
  assert.equal(evaluate(code, { ...automatic, consecutivePassReadiness: { blocked: true } }), true);
  assert.equal(evaluate(code, { ...automatic, twoOccasionReadiness: { blocked: true } }), true);
  assert.equal(evaluate(code, { ...automatic, proceedWithCarryForward: true }), true);
  assert.equal(evaluate(code, { ...automatic, canProceedWithCarryForward: false, lessonWillProceed: false }), false);
});
test('option is available even when grades pass but repetition requirements remain, and only with a next lesson', () => {
  const code = expression(formPath, 'canProceedWithCarryForward');
  assert.equal(evaluate(code, { nextLessonAfterSelected: nextLesson, lessonPassed: true }), true);
  assert.equal(evaluate(code, { nextLessonAfterSelected: null, lessonPassed: false }), false);
});
for (const rule of ['advance_on_pass', 'manual', 'always_advance']) {
  test(`${rule}: form and subsequent record editing respect explicit progression`, () => {
    const approved = true;
    const input = { course, records: [], studentId: 'student', lesson, nextLesson, currentRecordGrades: { handling: '-' }, instructorProgressionApproved: approved };
    const context = {
      trainingSettings: { nextLessonRule: rule }, instructorProgressionApproved: approved,
      lessonWillProceed: rules.shouldAdvanceToNextLesson(rule, false, approved),
      consecutivePassReadiness: readiness.getConsecutivePassReadiness(input), twoOccasionReadiness: readiness.getTwoOccasionReadiness(input),
      selectedLesson: lesson, nextLessonAfterSelected: nextLesson,
    };
    assert.equal(evaluate(expression(formPath, 'nextLessonForRecord'), context), 'First solo');
    const edit = evaluate(expression('src/components/Students/StudentProfilePage.tsx', 'getNextLessonFromAssessment'), {
      getRecordCourse: () => course, getRecordLesson: () => lesson, trainingRecords: [],
      trainingSettings: { nextLessonRule: rule }, ...readiness, ...rules, isGradeAtLeastTarget: () => false,
    });
    assert.equal(edit({ id: 'record', studentId: 'student', instructorProgressionApproved: true }, { handling: '-' }), 'First solo');
  });
}
test('open deficiencies still prevent automatic solo/test progression', () => {
  assert.equal(evaluate(expression(formPath, 'lessonWillProceed'), { lessonMeetsProgressionRule: true, nextLessonBlockingDeficiencies: [{}] }), false);
});
