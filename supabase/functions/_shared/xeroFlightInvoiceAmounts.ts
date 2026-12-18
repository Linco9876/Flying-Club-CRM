interface LineAmount {
  quantity: number;
  unitAmount: number;
}

interface LevyLine extends LineAmount {
  name: string;
}

const cents = (value: number) =>
  Math.round(value * 100 + Math.abs(value) * Number.EPSILON * 100);

export function invoiceLineAmount(amountCents: number, quantity: number): LineAmount {
  if (quantity > 0) {
    const unitAmount = Math.round(amountCents / quantity * 100) / 10000;
    if (cents(quantity * unitAmount) === amountCents) {
      return { quantity, unitAmount };
    }
  }
  return { quantity: 1, unitAmount: amountCents / 100 };
}

interface FlightInvoiceAmountsInput {
  cost: number;
  quantity: number;
  flightHours: number;
  levyAmount: number;
  levySnapshot: unknown;
  splitGross: number | null;
}

export function flightInvoiceAmounts(
  input: FlightInvoiceAmountsInput,
): { hire: LineAmount; levies: LevyLine[] } {
  const { cost, quantity, flightHours, levyAmount, levySnapshot, splitGross } =
    input;
  const costCents = cents(cost);
  const levyCents = cents(levyAmount);
  if (!Number.isFinite(costCents) || costCents <= 0) {
    throw new Error("This flight has no valid billable amount.");
  }
  if (levyCents === 0) {
    return { hire: invoiceLineAmount(costCents, quantity), levies: [] };
  }

  const grossCents = splitGross === null ? costCents : cents(splitGross);
  if (
    !Number.isFinite(levyCents) || levyCents < 0 || levyCents > grossCents ||
    !Number.isFinite(grossCents) || costCents > grossCents
  ) {
    throw new Error(
      "The saved aircraft levy and flight charge need review before invoicing.",
    );
  }

  // The approved member share is the same proportion of the levy as of the whole flight.
  const billedLevyCents = Math.round(levyCents * (costCents / grossCents));
  const hire = invoiceLineAmount(costCents - billedLevyCents, quantity);
  if (billedLevyCents === 0) return { hire, levies: [] };

  const savedLevies = Array.isArray(levySnapshot)
    ? levySnapshot.map((value: unknown) => {
      const row = value as
        | { name?: unknown; amount?: unknown; basis?: unknown }
        | null;
      const name = typeof row?.name === "string" ? row.name.trim() : "";
      const hourly = row?.basis === "hour";
      const rate = Number(row?.amount);
      const amount = rate * (hourly ? flightHours : 1);
      const valid = name !== "" && Number.isFinite(amount) && amount > 0 &&
        (hourly || row?.basis === "flight");
      return { name, amount, rate, hourly, valid };
    })
    : [];
  const savedTotal = savedLevies.reduce((sum, line) => sum + line.amount, 0);
  if (
    !savedLevies.every((line) => line.valid) || cents(savedTotal) !== levyCents
  ) {
    // Older records can carry the full charge without the original component breakdown.
    return {
      hire,
      levies: [{
        name: "Aircraft levy",
        quantity: 1,
        unitAmount: billedLevyCents / 100,
      }],
    };
  }

  let usedCents = 0;
  let runningAmount = 0;
  const levies = savedLevies.flatMap(({ name, amount, rate, hourly }) => {
    // Round the running total so individually rounded lines still add up to the saved levy.
    runningAmount += amount;
    const nextCents = Math.round(
      billedLevyCents * (runningAmount / savedTotal),
    );
    const lineCents = nextCents - usedCents;
    usedCents = nextCents;
    if (lineCents === 0) return [];
    const levyQuantity = Math.round(flightHours * 1000) / 1000;
    if (
      splitGross === null && hourly && cents(rate * levyQuantity) === lineCents
    ) {
      return [{ name, quantity: levyQuantity, unitAmount: rate }];
    }
    return [{ name, quantity: 1, unitAmount: lineCents / 100 }];
  });
  return { hire, levies };
}
