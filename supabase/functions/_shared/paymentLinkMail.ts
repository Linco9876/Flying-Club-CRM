import { letter } from "./portalLetter.ts";
interface Payment {
  memberName: string;
  amount: number;
  checkoutUrl: string;
}
const dollars = (value: number) =>
  new Intl.NumberFormat("en-AU", { currency: "AUD", style: "currency" }).format(
    value,
  );
export const buildTopupEmail = ({ memberName, amount, checkoutUrl }: Payment) =>
  letter({
    eyebrow: "Pilot account",
    title: "Add prepaid funds",
    preview: "Top up your pilot account by " + dollars(amount) + ".",
    intro: [
      "Hi " + (memberName || "there") + ",",
      "Your prepaid balance needs to cover the full cost of your flight. Top-ups are available in $1,000 increments.",
    ],
    feature: "Account top-up",
    rows: [["Total (AUD)", dollars(amount)]],
    action: { label: "Add funds securely", url: checkoutUrl },
  });
export const buildFlightPaymentEmail = (
  {
    memberName,
    amount,
    checkoutUrl,
    aircraftRegistration,
    flightTypeName,
    flightDate,
  }: Payment & {
    aircraftRegistration: string;
    flightTypeName: string;
    flightDate: string;
  },
) =>
  letter({
    eyebrow: "Flight payment",
    title: "Your flight is ready for payment",
    preview: "Pay " + dollars(amount) + " securely with Stripe.",
    intro: [
      "Hi " + (memberName || "there") + ",",
      "Your flight has been logged. Check the details below before you pay.",
    ],
    feature: flightTypeName || "Flight details",
    rows: [["Aircraft", aircraftRegistration], ["Flight date", flightDate], [
      "Total (AUD)",
      dollars(amount),
    ]],
    action: { label: "Pay securely with Stripe", url: checkoutUrl },
  });
