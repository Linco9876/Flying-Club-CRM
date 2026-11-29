import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = ts.createSourceFile('Calendar.tsx', readFileSync('src/components/Calendar/Calendar.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const wanted = ['parseHour', 'calendarStartHour', 'calendarEndHour', 'getTimeSlots', 'getTimeFromSlot'];
const declarations = new Map();
function visit(node) {
  if (ts.isVariableDeclaration(node) && wanted.includes(node.name.getText(source))) declarations.set(node.name.getText(source), `const ${node.getText(source)};`);
  ts.forEachChild(node, visit);
}
visit(source);
const code = ts.transpile(wanted.map(name => declarations.get(name)).join('\n') + '\n({calendarStartHour,calendarEndHour,slots:getTimeSlots(),getTimeFromSlot});');
for (const snap of [15, 30, 60]) {
  test(`24-hour toggle exposes midnight to the final slot at ${snap}-minute intervals`, () => {
    const context = { organisationSettings: { booking_day_start: '06:00', booking_day_end: '20:00' }, calendarSettings: { snap_duration: snap } };
    const normal = runInNewContext(code, { ...context, show24Hours: false });
    const full = runInNewContext(code, { ...context, show24Hours: true });
    assert.equal(normal.calendarStartHour, 6);
    assert.equal(normal.calendarEndHour, 20);
    assert.equal(full.slots.length, 24 * 60 / snap);
    assert.equal(full.getTimeFromSlot(full.slots[0]).hour, 0);
    const last = full.getTimeFromSlot(full.slots.at(-1));
    assert.equal(last.hour * 60 + last.minute, 1440 - snap);
    assert.equal(runInNewContext(code, { ...context, show24Hours: false }).slots.length, normal.slots.length);
  });
}
