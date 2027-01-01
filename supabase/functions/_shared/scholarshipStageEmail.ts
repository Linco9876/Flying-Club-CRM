import { letter } from "./portalLetter.ts";
export type ScholarshipStageEmail = {
  year: number;
  name: string;
  email: string;
  contact_email: string;
  stage: "reading" | "exam";
  kind: "opening" | "deadline";
  opens_at: string;
  closes_at: string;
};
export function buildScholarshipStageEmail(d: ScholarshipStageEmail) {
  const stage = d.stage === "reading" ? "reading period" : "exam";
  const date = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(d.closes_at));
  const subject = `BFC Scholarship ${d.year} — ${stage} ${
    d.kind === "opening" ? "now open" : "closes soon"
  }`;
  const url =
    `https://portal.bendigoflyingclub.com.au/scholarship?year=${d.year}`;
  const lines = [
    `Hi ${d.name || "there"},`,
    d.kind === "opening"
      ? `Your scholarship ${stage} is now open.`
      : `Your scholarship ${stage} closes within 24 hours and is still incomplete.`,
    `Closes ${date}. All times are Bendigo local time.`,
    d.stage === "reading"
      ? "Read the study material, then select “I have finished reading” in your progress portal."
      : "Your answers save automatically as you work. Select “Submit exam” before the deadline to finish. Saving answers does not submit your exam.",
    `Open your progress portal: ${url}`,
    `Sign in with ${d.email} and request a fresh email code.`,
    `For help, email ${d.contact_email}.`,
  ];
  const [greeting, status, , instructions, , signIn, help] = lines;
  const html = letter({
    eyebrow: "Scholarship · " + d.year,
    title: (d.stage === "reading" ? "Reading period" : "Exam") +
      (d.kind === "opening" ? " now open" : " closes soon"),
    preview: status,
    intro: [greeting, status, instructions],
    feature: "Closes " + date,
    rows: [["Time zone", "Bendigo local time"]],
    action: { label: "Open your progress portal", url },
    notes: [signIn, help],
  }).html;
  return { subject, text: lines.join("\n\n"), html };
}

export function scholarshipSignInEmail(year: number, code: string) {
  const url = "https://portal.bendigoflyingclub.com.au/scholarship?year=" +
    year;
  return letter({
    eyebrow: "Scholarship · " + year,
    title: "Your sign-in code",
    preview: "Use your one-time code to access your scholarship application.",
    intro: ["Enter this code in your scholarship portal within 10 minutes."],
    feature: code,
    action: { label: "Return to the scholarship portal", url },
    notes: [
      "Keep this code private. If you didn’t request it, you can ignore this email.",
    ],
  }).html;
}
