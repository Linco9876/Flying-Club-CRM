import type { TrainingRecord } from '../types';

export function linkedTestCommentSections(record: Pick<TrainingRecord, 'reviewDetails' | 'comments' | 'flightReviewNotes'>) {
  if (record.reviewDetails) {
    return [
      { title: 'Flight comments / debrief', text: record.reviewDetails.flightComments },
      { title: 'Findings', text: record.reviewDetails.findings },
      { title: 'Further training / follow-up', text: record.reviewDetails.followUp },
    ].filter(section => section.text.trim());
  }
  return [{ title: 'Test comments and follow-up', text: [...new Set([record.comments, record.flightReviewNotes].filter(value => value?.trim()))].join('\n\n') }].filter(section => section.text.trim());
}
