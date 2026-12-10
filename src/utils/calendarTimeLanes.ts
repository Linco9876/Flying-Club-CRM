export interface CalendarLaneItem<T> {
  item: T;
  start: Date;
  end: Date;
}

export interface CalendarLanePlacement<T> extends CalendarLaneItem<T> {
  lane: number;
}

export const layoutCalendarLanes = <T>(items: CalendarLaneItem<T>[]): CalendarLanePlacement<T>[] => {
  const laneEnds: number[] = [];

  return [...items]
    .sort((left, right) => left.start.getTime() - right.start.getTime() || left.end.getTime() - right.end.getTime())
    .map((item) => {
      const start = item.start.getTime();
      let lane = laneEnds.findIndex(end => end <= start);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = item.end.getTime();
      return { ...item, lane };
    });
};
