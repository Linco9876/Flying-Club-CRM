import assert from 'node:assert/strict';
import test from 'node:test';
import { pilotFilePrimaryTab, shouldUseTrainingSubtab, requestedTrainingRecord, resolveProfileTabs, profileTabParams } from './studentProfileTabNavigation.ts';

test('opening records without a deep link does not target an unassigned historical lesson', () => {
  const records = [{ id: 'paper', lessonId: null }, { id: 'circuits', lessonId: 'lesson-circuits' }];
  assert.equal(requestedTrainingRecord(records, null, null), undefined);
  assert.equal(requestedTrainingRecord(records, '', ''), undefined);
  assert.equal(requestedTrainingRecord(records, 'paper', null), records[0]);
  assert.equal(requestedTrainingRecord(records, null, 'lesson-circuits'), records[1]);
  assert.equal(requestedTrainingRecord(records, 'missing', 'lesson-circuits'), undefined);
});

test('Pilot File deep links retain documents and logbook while training remains the default', () => {
  assert.equal(pilotFilePrimaryTab('documents'), 'documents');
  assert.equal(pilotFilePrimaryTab('logbook'), 'logbook');
  for (const tab of [null, 'training', 'reviews', 'exams', 'courses', 'unknown']) {
    assert.equal(pilotFilePrimaryTab(tab), 'training');
  }
});

test('staff Exams and Courses are independent profile tabs after Pilot File', () => {
  for (const tabId of ['exams', 'courses']) {
    assert.equal(shouldUseTrainingSubtab({
      tabId,
      activeTab: 'training',
      isOwnStudentPortal: false,
      portalSection: undefined,
    }), false);
  }
});

test('self-service Exams and Courses remain compact Pilot File subtabs', () => {
  for (const tabId of ['exams', 'courses']) {
    assert.equal(shouldUseTrainingSubtab({
      tabId,
      activeTab: 'training',
      isOwnStudentPortal: true,
      portalSection: 'training',
    }), true);
  }
});

test('training records and reviews remain Pilot File subtabs', () => {
  for (const tabId of ['training', 'reviews']) {
    assert.equal(shouldUseTrainingSubtab({
      tabId,
      activeTab: 'training',
      isOwnStudentPortal: false,
      portalSection: undefined,
    }), true);
  }

  assert.equal(shouldUseTrainingSubtab({
    tabId: 'reviews',
    activeTab: 'exams',
    isOwnStudentPortal: false,
    portalSection: undefined,
  }), true);
});

test('entering Pilot File from another primary tab always selects training records', () => {
  for (const activeTab of ['exams', 'courses', 'documents', 'profile', 'logbook']) {
    assert.equal(shouldUseTrainingSubtab({
      tabId: 'training', activeTab, isOwnStudentPortal: false, portalSection: undefined,
    }), true);
  }
});


test('every main profile tab switches from every other tab without retaining hidden content', () => {
  const tabs = ['profile', 'documents', 'logbook', 'training', 'exams', 'courses', 'billing', 'safety', 'timeline'];
  for (const pathname of ['/students/student-id', '/training/student-id']) {
    for (const from of tabs) for (const to of tabs) {
      const previous = new URLSearchParams({ tab: from, subtab: 'exams' });
      const next = profileTabParams(previous, to, undefined);
      assert.deepEqual(resolveProfileTabs(next, undefined, pathname), {
        activeTab: to, trainingSubtab: 'training',
      }, `${pathname}: ${from} -> ${to}`);
    }
  }
});

test('all self-service Pilot File subtabs switch correctly including from documents and logbook', () => {
  const tabs = ['training', 'reviews', 'exams', 'courses', 'documents', 'logbook'];
  for (const from of tabs) for (const to of tabs) {
    const previous = profileTabParams(new URLSearchParams(), from, 'training');
    const next = profileTabParams(previous, to, 'training');
    const documentTab = to === 'documents' || to === 'logbook';
    assert.deepEqual(resolveProfileTabs(next, 'training', '/my-training'), {
      activeTab: documentTab ? to : 'training', trainingSubtab: documentTab ? 'training' : to,
    });
  }
});

test('history navigation and direct links resolve independently of the previously rendered tab', () => {
  const history = ['', 'tab=exams', 'tab=training&subtab=reviews', 'tab=profile'];
  for (const query of [...history, ...[...history].reverse(), ...history]) {
    const expected = query === 'tab=exams' ? 'exams' : query.includes('reviews') ? 'training' : 'profile';
    assert.equal(resolveProfileTabs(new URLSearchParams(query), undefined, '/students/id').activeTab, expected);
  }
  assert.deepEqual(resolveProfileTabs(new URLSearchParams('tab=reviews'), undefined, '/students/id'), {
    activeTab: 'training', trainingSubtab: 'reviews',
  });
  assert.equal(resolveProfileTabs(new URLSearchParams(), undefined, '/training/id').activeTab, 'training');
  assert.equal(resolveProfileTabs(new URLSearchParams('tab=exams'), 'documents', '/documents').activeTab, 'documents');
  assert.equal(resolveProfileTabs(new URLSearchParams('tab=exams'), 'training', '/my-training').trainingSubtab, 'exams');
});

test('leaving a deep link removes record actions but retains the course filter', () => {
  const original = new URLSearchParams('tab=training&subtab=reviews&reviewId=r&recordId=t&lessonId=l&licenceId=x&action=review-licence&courseId=c');
  const next = profileTabParams(original, 'documents', undefined);
  assert.equal(next.toString(), 'tab=documents&courseId=c');
  assert.equal(original.get('reviewId'), 'r');
});

