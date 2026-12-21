import { buildLogbookLessonDestination } from './logbookEntries.ts';

interface FlightLink {
  id: string;
  student_id: string;
  booking_id?: string | null;
}

interface RecordLink {
  id: string;
  flight_log_id: string | null;
  booking_id: string | null;
}

export interface LogbookTrainingRecord extends RecordLink {
  student_id: string;
  course_id: string | null;
  lesson_id: string | null;
  is_flight_review: boolean;
  flight_review_record_id: string | null;
  flight_review_type: string | null;
  flight_review_result: string | null;
  training_courses?: { title: string | null } | null;
  training_lessons?: { name: string | null; is_flight_test: boolean | null } | null;
}

export interface LogbookReviewRecord extends RecordLink {
  candidate_id: string;
  source_training_record_id: string | null;
  template_title: string | null;
  review_type: string;
  status: string;
}

export interface LogbookComplianceRecord extends RecordLink {
  candidate_instructor_id: string;
  check_type: string;
  status: string;
  outcome: string;
}

export interface LogbookRecordComment {
  id: string;
  title: string;
  detail?: string;
  destination?: string | null;
}

const outcomeLabels: Record<string, string> = {
  draft: 'Draft',
  in_progress: 'In progress',
  completed: 'Completed',
  further_training_required: 'Further training required',
  cancelled: 'Cancelled',
  remedial_required: 'Remedial training required',
  voided: 'Voided',
  satisfactory: 'Satisfactory',
  unsatisfactory: 'Unsatisfactory',
  pass: 'Passed',
  fail: 'Further training required',
};

const reviewTitles: Record<string, string> = {
  raaus_bfr: 'RAAus Biennial Flight Review',
  raaus_rpc_flight_test: 'RAAus RPC Flight Test',
  raaus_cross_country_flight_test: 'RAAus Cross-Country Flight Test',
  raaus_pax_endorsement: 'RAAus Passenger Endorsement',
  raaus_course_flight_test: 'RAAus Course Flight Test',
  casa_class_review: 'CASA Class Review',
  casa_course_flight_test: 'CASA Course Flight Test',
  club_check: 'Club Check',
  custom_review: 'Flight Review',
};

const complianceTitles: Record<string, string> = {
  initial_issue: 'Instructor Rating Initial Issue',
  sp_check: 'Instructor Standardisation and Proficiency Check',
  renewal: 'Instructor Rating Renewal',
};

const addToIndex = <T>(index: Map<string, T[]>, key: string, record: T) => {
  const records = index.get(key);
  if (records) records.push(record);
  else index.set(key, [record]);
};

function indexFlightRecords<T extends RecordLink>(records: T[]) {
  const byId = new Map(records.map(record => [record.id, record]));
  const byFlight = new Map<string, T[]>();
  const byBooking = new Map<string, T[]>();
  for (const record of byId.values()) {
    if (record.flight_log_id) addToIndex(byFlight, record.flight_log_id, record);
    else if (record.booking_id) addToIndex(byBooking, record.booking_id, record);
  }
  return {
    byId,
    forFlight: (flight: FlightLink) => [
      ...(byFlight.get(flight.id) ?? []),
      ...(flight.booking_id ? byBooking.get(flight.booking_id) ?? [] : []),
    ],
  };
}

export function buildLogbookRecordComments(
  flights: FlightLink[],
  trainingRows: LogbookTrainingRecord[],
  reviewRows: LogbookReviewRecord[],
  complianceRows: LogbookComplianceRecord[],
) {
  const training = indexFlightRecords(trainingRows);
  const reviews = indexFlightRecords(reviewRows);
  const compliance = indexFlightRecords(complianceRows);
  const reviewsBySource = new Map<string, LogbookReviewRecord[]>();
  for (const review of reviews.byId.values()) {
    if (review.source_training_record_id) addToIndex(reviewsBySource, review.source_training_record_id, review);
  }

  const commentsByFlight: Record<string, LogbookRecordComment[]> = {};
  for (const flight of flights) {
    const trainingRecords = training.forFlight(flight).filter(record => record.student_id === flight.student_id);
    const attachedReviews = new Map(reviews.forFlight(flight)
      .filter(review => review.candidate_id === flight.student_id).map(review => [review.id, review]));
    for (const record of trainingRecords) {
      const linked = record.flight_review_record_id ? reviews.byId.get(record.flight_review_record_id) : undefined;
      for (const review of [...(reviewsBySource.get(record.id) ?? []), ...(linked ? [linked] : [])]) {
        if (review.candidate_id === flight.student_id && !review.flight_log_id && !review.booking_id) {
          attachedReviews.set(review.id, review);
        }
      }
    }

    const mirroredTrainingIds = new Set([...attachedReviews.values()].map(review => review.source_training_record_id));
    const comments: LogbookRecordComment[] = [];
    for (const record of trainingRecords) {
      const course = record.training_courses?.title?.trim();
      const lesson = record.training_lessons?.name?.trim();
      const isAssessment = record.is_flight_review || record.training_lessons?.is_flight_test;
      if ((isAssessment && mirroredTrainingIds.has(record.id)) ||
        (record.flight_review_record_id && attachedReviews.has(record.flight_review_record_id))) continue;
      const title = (isAssessment ? record.flight_review_type?.trim() : '') || lesson || course || (isAssessment ? 'Flight Review or Test' : 'Training record');
      const result = isAssessment && record.flight_review_result ? outcomeLabels[record.flight_review_result] : undefined;
      comments.push({
        id: `training:${record.id}`,
        title,
        detail: [course !== title ? course : '', result].filter(Boolean).join(' · '),
        destination: buildLogbookLessonDestination({
          studentId: record.student_id, courseId: record.course_id, lessonId: record.lesson_id, trainingRecordId: record.id,
        }),
      });
    }

    for (const review of attachedReviews.values()) {
      const params = new URLSearchParams({ tab: 'training', subtab: 'reviews', reviewId: review.id });
      const type = review.review_type.replaceAll('_', ' ').trim();
      const title = review.template_title?.trim() || reviewTitles[review.review_type]
        || (type ? type[0].toUpperCase() + type.slice(1) : 'Flight Review');
      const courses = new Set(trainingRecords.filter(record =>
        ((record.is_flight_review || record.training_lessons?.is_flight_test) && record.id === review.source_training_record_id) ||
        record.flight_review_record_id === review.id)
        .map(record => record.training_courses?.title?.trim()).filter(course => course && course !== title));
      comments.push({
        id: `review:${review.id}`,
        title,
        detail: [...courses, outcomeLabels[review.status]].filter(Boolean).join(' · '),
        destination: `/students/${encodeURIComponent(review.candidate_id)}?${params}`,
      });
    }

    for (const record of compliance.forFlight(flight)) {
      if (record.candidate_instructor_id !== flight.student_id) continue;
      comments.push({
        id: `compliance:${record.id}`,
        title: complianceTitles[record.check_type] || 'Instructor compliance check',
        detail: record.status === 'completed' ? outcomeLabels[record.outcome] || 'Completed' : outcomeLabels[record.status],
      });
    }
    commentsByFlight[flight.id] = comments;
  }
  return commentsByFlight;
}

export function logbookCommentLines(comment: string | null | undefined, records: LogbookRecordComment[]) {
  return [comment?.trim(), ...records.map(record => [record.title, record.detail].filter(Boolean).join(' · '))]
    .filter(Boolean).join('\n');
}
