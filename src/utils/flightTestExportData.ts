import { supabase } from '../lib/supabase';
import { loadRelatedRecordRows } from './trainingRecordQueries';

/** Fetch complete authorised records at export time, rather than exporting a partial UI summary. */
export async function loadFlightTestsForExport(ids: string[]) {
  const unique = [...new Set(ids)];
  const [records, items] = await Promise.all([
    loadRelatedRecordRows(unique, (batch, from, to) => supabase.from('flight_review_records').select('*').in('id', batch).order('id').range(from, to)),
    loadRelatedRecordRows(unique, (batch, from, to) => supabase.from('flight_review_record_items').select('*').in('review_record_id', batch).order('sort_order').order('id').range(from, to)),
  ]);
  const result = new Map(records.map(record => [record.id as string, { record, items: items.filter(item => item.review_record_id === record.id) }]));
  for (const id of unique) {
    const entry = result.get(id);
    if (!entry) throw new Error('A linked test could not be loaded. Retry the export so it includes the full record.');
    const expected = entry.record.template_snapshot?.review_configuration?.checklist || [];
    if (expected.some((item: { key: string }) => !entry.items.some(saved => saved.template_item_key === item.key))) {
      throw new Error('The test checklist is incomplete. Reopen the test before exporting.');
    }
  }
  return result;
}

export const testResultLabel = (result: string) => ({ satisfactory: 'Satisfactory', not_assessed: 'Not assessed', further_training: 'Further training required', not_applicable: 'Not applicable' })[result] || result;
