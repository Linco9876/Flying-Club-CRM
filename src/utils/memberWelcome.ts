export const welcomeContactFields = [
  ["name", "Full name"],
  ["mobile_phone", "Mobile"],
  ["address", "Address"],
  ["emergency_contact_name", "Emergency contact name"],
  ["emergency_contact_phone", "Emergency contact phone"],
  ["emergency_contact_relationship", "Relationship to you"],
] as const;
export const welcomeIntentions = [
  ["continue", "Continue my flight training"],
  ["learn", "Start learning to fly"],
  ["hire", "Hire aircraft"],
  ["review", "A review, endorsement or further training"],
  ["club", "Club membership only"],
] as const;
export type WelcomeAnswers = {
  intentions: string[];
  pathway: string;
  experience: string;
  review: string;
  confirmed: boolean;
  step: number;
};
export const hasWelcomeLandline = (profile: Record<string, unknown>) =>
  ["home_phone", "work_phone"].some(key => String(profile[key] || "").trim());

export const missingWelcomeDetails = (profile: Record<string, unknown>) =>
  welcomeContactFields
    .filter(([key]) => !String(profile[key] || "").trim() && (key !== "mobile_phone" || !hasWelcomeLandline(profile)))
    .map(([, label]) => label);
export const hasFlyingIntent = (intentions: string[]) =>
  intentions.some((value) => value !== "club");
export const toggleWelcomeIntention = (values: string[], value: string) =>
  value === "club"
    ? values.includes("club")
      ? []
      : ["club"]
    : values.includes(value)
      ? values.filter((v) => v !== value)
      : [...values.filter((v) => v !== "club"), value];
