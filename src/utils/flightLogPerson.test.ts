import {test} from 'node:test';
import assert from 'node:assert/strict';
import {flightLogPerson,logbookCsvCell} from './flightLogPerson.ts';
import {filterAndSortLogbookEntries,DEFAULT_LOGBOOK_FILTERS} from './logbookFilters.ts';
test('guest booking name replaces placeholder without a shared-profile link',()=>{
 const person=flightLogPerson({student_id:'shared',student:{id:'shared',name:'Guest / Casual Booking'},booking:{is_guest_booking:true,guest_name:'  AJ Deacon  '}});
 assert.deepEqual(person,{id:null,name:'AJ Deacon',isGuest:true});
 assert.equal(logbookCsvCell(person.name),'"AJ Deacon"');
 const entries=[{start_time:'2026-11-15T01:00:00Z',otherPilotOrCrew:person.name}];
 assert.equal(filterAndSortLogbookEntries(entries,{...DEFAULT_LOGBOOK_FILTERS,search:'deacon'}).length,1);
});
test('visitor fallback works for missing booking name, including array relations',()=>{
 assert.equal(flightLogPerson({student:{name:'Guest / Casual Booking'},booking:[{is_guest_booking:true,guest_name:' ',casual_contact:[{name:'Matt Harrington'}]}]}).name,'Matt Harrington');
});
test('upgraded members use their real profile; names are not replaced by stale guest text',()=>{
 assert.deepEqual(flightLogPerson({student_id:'member',student:{id:'member',name:'Current Name'},booking:{is_guest_booking:false,guest_name:'Old Name'}}),{id:'member',name:'Current Name',isGuest:false});
});
test('missing guest identity is explicit, never invented or linked to placeholder',()=>{
 assert.deepEqual(flightLogPerson({student_id:'shared',student:{id:'shared',name:'Guest / Casual Booking'},booking:{is_guest_booking:true}}),{id:null,name:'Guest name not recorded',isGuest:true});
});
test('ordinary members and fallback users retain name and profile',()=>{
 assert.deepEqual(flightLogPerson({student_id:'member'},{id:'member',name:'Member'}),{id:'member',name:'Member',isGuest:false});
});
test('CSV preserves names, commas, quotes, Unicode and newlines, neutralises formulas',()=>{
 assert.equal(logbookCsvCell('Zoë, "Pilot"\nLine 2'),'"Zoë, ""Pilot""\nLine 2"');
 assert.equal(logbookCsvCell('=1+1'),'"\'=1+1"');
 assert.equal(logbookCsvCell(1.4),'"1.4"');
});
