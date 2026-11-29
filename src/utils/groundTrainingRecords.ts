export type TrainingLogKind = 'flight' | 'ground';

export const trainingLogTable = (kind: TrainingLogKind = 'flight') =>
  kind === 'ground' ? 'ground_session_logs' : 'flight_logs';

export const trainingLogLinkColumn = (kind: TrainingLogKind = 'flight') =>
  kind === 'ground' ? 'ground_session_log_id' : 'flight_log_id';

export const groundSessionMinutes = (start: string, end: string) =>
  Math.max(0, Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000));

export const trainingRecordLogFields = (log: {
  id: string; log_kind?: TrainingLogKind; start_time: string; end_time: string;
  dual_time: number; solo_time: number;
}) => log.log_kind === 'ground'
  ? { flightLogId: undefined, groundSessionLogId: log.id, groundTimeMin: groundSessionMinutes(log.start_time, log.end_time), dualTimeMin: 0, soloTimeMin: 0 }
  : { flightLogId: log.id, groundSessionLogId: undefined, groundTimeMin: 0, dualTimeMin: Math.round(log.dual_time * 60), soloTimeMin: Math.round(log.solo_time * 60) };
