import { letter } from "./portalLetter.ts";
export type ScholarshipEmail = {
  year?: number;
  name: string;
  email: string;
  kind: "confirmed" | "rescheduled" | "cancelled";
  start_time: string;
  contact_email: string;
  arrival_information: string;
};
export function buildScholarshipEmail(data: ScholarshipEmail) {
  const start = new Date(data.start_time);
  const flight = new Date(start.getTime() + 45 * 60_000);
  const end = new Date(start.getTime() + 105 * 60_000);
  const date = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(start);
  const time = (d: Date) =>
    new Intl.DateTimeFormat("en-AU", {
      timeZone: "Australia/Sydney",
      hour: "numeric",
      minute: "2-digit",
    }).format(d);
  const subject = `Bendigo Flying Club Scholarship${
    data.year ? " " + data.year : ""
  } — interview ${data.kind}`;
  const contact = data.kind === "cancelled"
    ? `For help, email ${data.contact_email}.`
    : `To cancel or reschedule, email ${data.contact_email}.`;
  const lines = [
    `Hi ${data.name},`,
    `Your Bendigo Flying Club Scholarship interview is ${data.kind}.`,
    date,
    `Ground interview: ${time(start)} – ${time(flight)} (45 minutes)`,
    `Flight: ${time(flight)} – ${time(end)} (1 hour)`,
    "All times are Bendigo local time (Australia/Sydney).",
    ...(data.kind === "cancelled"
      ? ["Both the ground session and flight have been cancelled."]
      : [data.arrival_information]),
    contact,
    ...(data.year
      ? [
        `Scholarship round: https://portal.bendigoflyingclub.com.au/scholarship?year=${data.year}`,
      ]
      : []),
  ];
  const html = letter({
    eyebrow: "Scholarship" + (data.year ? " · " + data.year : ""),
    title: "Interview " + data.kind,
    preview: lines[1],
    intro: [
      lines[0],
      data.kind === "cancelled"
        ? "Both the ground session and flight have been cancelled."
        : "Here are your interview and flight times at Bendigo.",
    ],
    feature: date,
    rows: [[
      "Ground interview",
      time(start) + " – " + time(flight) + " (45 minutes)",
    ], [
      "Flight",
      time(flight) + " – " + time(end) + " (1 hour)",
    ]],
    notes: [
      "All times are Bendigo local time.",
      ...(data.kind === "cancelled" ? [] : [data.arrival_information]),
      contact,
    ],
    action: data.year
      ? {
        label: "View scholarship round",
        url: "https://portal.bendigoflyingclub.com.au/scholarship?year=" +
          encodeURIComponent(data.year),
      }
      : undefined,
  }).html;
  return { subject, text: lines.join("\n\n"), html };
}
