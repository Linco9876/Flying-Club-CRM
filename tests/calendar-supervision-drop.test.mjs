import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

// Exercise the actual overlay event handlers without mounting the full calendar.
const source = ts.createSourceFile('Calendar.tsx', readFileSync(new URL('../src/components/Calendar/Calendar.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let initializer;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'getUnavailabilityBlockProps') initializer = node.initializer.getText(source);
  ts.forEachChild(node, visit);
}
visit(source);
assert.ok(initializer);
const code = ts.transpile(`const getProps = ${initializer}; getProps;`);

function setup(dragging = true) {
  const drops = [];
  const edits = [];
  const getProps = runInNewContext(code, {
    draggedSupervisionBooking: dragging ? { id: 'existing-booking' } : null,
    canManageInstructorDowntime: () => true,
    handleSupervisionDrop: (event, id) => drops.push(id),
    openInstructorDowntimeEditor: period => edits.push(period.id),
  });
  const props = getProps({ source: 'absence', id: 'absence-1', resourceType: 'instructor', resourceId: 'new-supervisor', reason: 'Unavailable' });
  const event = { prevented: false, stopped: false, dataTransfer: {}, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
  return { props, event, drops, edits };
}

test('supervision can be dropped onto an editable unavailable instructor overlay', () => {
  const { props, event, drops, edits } = setup();
  props.onDragOver(event);
  assert.equal(event.prevented, true);
  assert.equal(event.stopped, true);
  assert.equal(event.dataTransfer.dropEffect, 'move');
  props.onDrop(event);
  assert.deepEqual(drops, ['new-supervisor']);
  assert.deepEqual(edits, []);
});

test('ordinary downtime editing remains available and unrelated drags are not accepted', () => {
  const { props, event, edits } = setup(false);
  props.onDragOver(event);
  assert.equal(event.prevented, false);
  props.onClick(event);
  assert.deepEqual(edits, ['absence-1']);
});
