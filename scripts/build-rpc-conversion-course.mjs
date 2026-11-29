import { mkdirSync, writeFileSync } from 'node:fs';
import { course, courseId, lessons, requirements, pathways, hourPlans, sources } from './rpc-conversion-course.mjs';

const sourceLink = id => {
  const [, title, url] = sources.find(source => source[0] === id);
  return `[${title}](${url})`;
};
const research = [
  '# RAAus RPC conversion course - Group A',
  'Published club course | Research checked 13 September 2026',
  course.description,
  '## Requirements and source hierarchy',
  'Use the current Operations Manual and applicable bulletin ahead of older advisory material or application forms. The linked sources were available publicly on the research date; current instructor-portal forms and school procedures still require CFI verification.',
  ...requirements.map(r => `${r.text} ${sourceLink(r.source)}`),
  'The older RPC002 example uses a less precise total-time wording. Use the current manual for eligibility, and obtain the current form before lodging an application. Do not use older broad credit examples to promise a short Group A course to every aircraft-category holder.',
  '## Entry pathways',
  '| Pilot background | Course decision |\n|---|---|\n' + pathways.map(row => `| ${row.join(' | ')} |`).join('\n'),
  '## Recommended planning allowances',
  'These are proposed club estimates, not published RAAus recommended course durations. Competence and accepted experience determine the actual training. Ground contact includes the classroom sessions below; self-study and flight briefing/debrief time may require additional booking time.',
  ...hourPlans.map(plan => `**${plan.name}:** ${plan.note}`),
  'The no-credit baseline contains five pre-test flight hours and a separately budgeted final test. Actual flight time is reconciled from the logbook; a scheduled lesson duration is not evidence of hours flown. Review the estimate after CONV-04. Additional training is prescribed against specific observed gaps, not automatically against licence level.',
  '## Lesson sequence',
  '| Code | Lesson | Mode | Planned minutes |\n|---|---|---|---:|\n' + lessons.map(l => `| ${l.code} | ${l.name} | ${l.mode} | ${l.minutes} |`).join('\n'),
  'Total: 330 ground minutes, 240 dual-training minutes, 60 solo minutes and 90 test minutes. Add flight briefing/debrief time as needed. A three-day intensive or four-to-five-day spaced delivery is a scheduling option only; weather, retention and individual performance control the pace.',
  '## Instructor assessment and progression',
  'Use the portal NC/S/C grading. Lessons record the criteria relevant to that task; final assessment requires C across the applicable course criteria. Apply the actual syllabus tolerances and aircraft limitations rather than invented generic speed or height targets. Record conditions, prompting, interventions and the remedial task. Ground and flight assessment evidence should support the decision, not just a tick against attendance.',
  'Before solo, the instructor checks the individual authorisation and ground/flight readiness. Before test, the CFI reconciles the evidence pack and actual hours. Passing the portal course documents training completion; it does not replace RAAus certificate or endorsement issue. Automatic licence/endorsement awards are disabled.',
  '## Optional follow-on work',
  'Passenger recognition: reconcile the relevant PIC ledger and requested endorsement in the completion audit; use a repeat authorised solo task if the plan requires it. Navigation: recognise documented existing privileges where accepted, or enrol the pilot in the existing cross-country course. A local familiarisation flight is not an automatic navigation endorsement. Tailwheel, another group or a substantially different aircraft needs an individual training decision.',
  'Group G: use the bulletin route shown above and an appropriately authorised school. Do not apply this Group A course or its hour package as the approval basis for a Group G recommendation.',
  '## Training rationale',
  `The ATSB investigation supports checking relevant recent aircraft experience even for highly experienced licence holders. The course therefore uses a diagnostic flight and an aircraft-differences card instead of assuming total time predicts conversion readiness. ${sourceLink('transition')}`,
  `The stall lesson is built around prevention, appropriate aircraft capability and instructor intervention gates. It does not prescribe intentional spins in an unsuitable aircraft. ${sourceLink('stall')}`,
  'The lesson activities and time allocations below are original proposed club course design, informed by the references and intended to be tailored by the CFI.',
  ...lessons.flatMap(l => [
    `## ${l.code}: ${l.name}`,
    `**Plan:** ${l.minutes} minutes ${l.mode}. **Objective:** ${l.objective}`,
    '**Exercises**\n\n' + l.exercises.map(e => `- ${e}`).join('\n'),
    `**Student preparation:** ${l.preparation}`,
    `**Study and discussion:** ${l.guide}`,
    `**Instructor guidance:** ${l.notes}`,
    '**Assessment:** ' + l.assessment.map(id => course.assessment_criteria.find(c => c.id === `rpc-conv-${id}`).name).join('; ') + '.',
  ]),
  '## Pilot evidence worksheet',
  '| Evidence | Record |\n|---|---|\n| Licence, issuing authority and review | Type, identifier, dates, copy location |\n| Recognised experience | Aircraft group/type, registration, source entries, dual/PIC, CFI decision |\n| Remaining training | Agreed dual/solo tasks, actual logged totals, review date |\n| Theory | Approved papers/results or credit evidence; remediation and signature |\n| Solo | Authorising instructor, date, task and limitations |\n| Endorsements | Requested, recognised, outstanding and issue evidence |\n| Final assessment | Examiner, outcome, logbook entry and application reference |\n| Release | Issued credential checked, personal limits and follow-up plan |',
  '## CFI preparation before delivery',
  'Verify the current instructor-portal exam and application versions; approve the credit/exam handling workflow; confirm aircraft and examiner suitability; attach the current local operating procedure and aircraft documents; review the proposed times and assessment matrix. This is an authored club course, not an RAAus-approved standalone syllabus.',
  '## References',
  ...sources.map(([, title, url, note]) => `- [${title}](${url}) - ${note}`),
].join('\n\n') + '\n';

const researchBrief = requirements.map(r => `${r.text}\n${sources.find(s => s[0] === r.source)[2]}`).join('\n\n');
const rows = lessons.map((l, index) => ({
  id: `77f4ed77-b734-4ad2-8f9b-1f34746a${String(index + 1).padStart(4, '0')}`,
  course_id: courseId, sort_order: index,
  name: l.name, objective: l.objective, sequence_code: l.code, sequence_title: l.name,
  stage: l.stage, duration_minutes: l.minutes,
  min_competency: ['CONV-04','CONV-05'].includes(l.code) ? 'Practice' : 'Assess',
  key_exercises: l.exercises, flight_exercises: l.exercises.join('\n'),
  theory: l.stage === 'ground' ? l.guide : 'Apply the current AFM/POH and the theory from the preparatory ground sessions.',
  student_preparation: l.preparation,
  instructor_notes: `Planning mode: ${l.mode}. ${l.notes}`,
  study_guide: l.guide + (index === 0 ? '\n\nRESEARCH AND PATHWAYS\n\n' + researchBrief + '\n\n' + pathways.map(([name,note]) => `${name}: ${note}`).join('\n\n') + '\n\nPLANNING\n\n' + hourPlans.map(p => `${p.name}: ${p.note}`).join('\n\n') : ''),
  assessment_criteria: [],
  pass_marks: Object.fromEntries(l.assessment.map(id => [`rpc-conv-${id}`, ['CONV-04','CONV-05'].includes(l.code) ? 'S' : 'C'])),
  is_flight_test: l.mode === 'test',
}));
const payload = { course, lessons: rows };
const q = value => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
const insert = (table, row) => {
  const cols = Object.keys(row).join(',');
  return `insert into public.${table} (${cols}) select ${cols} from jsonb_populate_record(null::public.${table}, ${q(row)});`;
};
const sql = `-- Insert-only course; never overwrite existing course content.\ndo $course$\nbegin\n if exists(select 1 from public.training_courses where id='${courseId}' or lower(title)=lower('${course.title}')) then\n  raise exception 'RPC conversion course already exists; inspect it instead of overwriting';\n end if;\n ${insert('training_courses',course)}\n ${rows.map(r => insert('training_lessons',r)).join('\n ')}\nend;\n$course$;\n`;
mkdirSync('docs/training', { recursive: true });
mkdirSync('tmp', { recursive: true });
writeFileSync('docs/training/raaus-rpc-conversion-course.md', research);
writeFileSync('docs/training/raaus-rpc-conversion-course.json', JSON.stringify(payload, null, 2) + '\n');
writeFileSync('tmp/create-rpc-conversion-course.sql', sql);
console.log(JSON.stringify({ courseId, lessons: rows.length, groundMinutes: rows.filter(l => l.stage === 'ground').reduce((n,l)=>n+l.duration_minutes,0), flightMinutes: rows.filter(l=>l.stage==='flight').reduce((n,l)=>n+l.duration_minutes,0), status: course.status }));
