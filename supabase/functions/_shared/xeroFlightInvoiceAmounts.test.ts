import { assertEquals, assertThrows } from "jsr:@std/assert";
import { flightInvoiceAmounts } from "./xeroFlightInvoiceAmounts.ts";

const fuel = { name: "Fuel levy", amount: 15, basis: "hour" };
const landing = { name: "Landing levy", amount: 12.50, basis: "flight" };
const flight = {
  cost: 637.50,
  quantity: 1.5,
  flightHours: 1.5,
  levyAmount: 22.50,
  levySnapshot: [fuel],
  splitGross: null,
};

Deno.test("itemises the saved fuel levy at the original hourly rate", () => {
  assertEquals(flightInvoiceAmounts(flight), {
    hire: { quantity: 1.5, unitAmount: 410 },
    levies: [{ name: "Fuel levy", quantity: 1.5, unitAmount: 15 }],
  });
});

Deno.test("keeps hourly and fixed levies distinct", () => {
  assertEquals(
    flightInvoiceAmounts({
      ...flight,
      cost: 650,
      levyAmount: 35,
      levySnapshot: [fuel, landing],
    }),
    {
      hire: { quantity: 1.5, unitAmount: 410 },
      levies: [
        { name: "Fuel levy", quantity: 1.5, unitAmount: 15 },
        { name: "Landing levy", quantity: 1, unitAmount: 12.50 },
      ],
    },
  );
});

Deno.test("keeps the fleet rate for a fuel levy rounded to a whole cent", () => {
  const { levies } = flightInvoiceAmounts({
    ...flight,
    quantity: 1.333,
    flightHours: 1.333,
    levyAmount: 20,
  });
  assertEquals(levies, [{
    name: "Fuel levy",
    quantity: 1.333,
    unitAmount: 15,
  }]);
});

Deno.test("an approved hours split bills only the member's allocated levies", () => {
  assertEquals(
    flightInvoiceAmounts({
      ...flight,
      cost: 325,
      quantity: 0.75,
      levyAmount: 35,
      levySnapshot: [fuel, landing],
      splitGross: 650,
    }),
    {
      hire: { quantity: 0.75, unitAmount: 410 },
      levies: [
        { name: "Fuel levy", quantity: 1, unitAmount: 11.25 },
        { name: "Landing levy", quantity: 1, unitAmount: 6.25 },
      ],
    },
  );
});

Deno.test("an approved dollar split adds up to the approved member charge", () => {
  assertEquals(
    flightInvoiceAmounts({
      ...flight,
      cost: 200,
      quantity: 0,
      splitGross: 637.50,
    }),
    {
      hire: { quantity: 1, unitAmount: 192.94 },
      levies: [{ name: "Fuel levy", quantity: 1, unitAmount: 7.06 }],
    },
  );
});

Deno.test("rounding across several levies preserves the saved levy total", () => {
  const amount = flightInvoiceAmounts({
    cost: 200.04,
    quantity: 0.5,
    flightHours: 0.5,
    levyAmount: 0.04,
    levySnapshot: [
      { name: "First levy", amount: 0.03, basis: "hour" },
      { name: "Second levy", amount: 0.05, basis: "hour" },
    ],
    splitGross: null,
  });
  const toCents = (
    { quantity, unitAmount }: { quantity: number; unitAmount: number },
  ) => Math.round((quantity * unitAmount + Number.EPSILON) * 100);
  assertEquals(amount.levies.reduce((sum, line) => sum + toCents(line), 0), 4);
  assertEquals(toCents(amount.hire), 20000);
});

Deno.test("uses the amount saved on an older flight when its levy details are unavailable", () => {
  for (const levySnapshot of [null, [], [null], [{ ...fuel, amount: 20 }]]) {
    assertEquals(flightInvoiceAmounts({ ...flight, levySnapshot }).levies, [
      { name: "Aircraft levy", quantity: 1, unitAmount: 22.50 },
    ]);
  }
});

Deno.test("a flight with no billed levy has only the hire line", () => {
  assertEquals(flightInvoiceAmounts({ ...flight, cost: 615, levyAmount: 0 }), {
    hire: { quantity: 1.5, unitAmount: 410 },
    levies: [],
  });
  assertEquals(
    flightInvoiceAmounts({
      ...flight,
      cost: 0.01,
      quantity: 0,
      splitGross: 637.50,
    }),
    {
      hire: { quantity: 1, unitAmount: 0.01 },
      levies: [],
    },
  );
});

Deno.test("a levy larger than the gross flight charge requires review", () => {
  assertThrows(
    () => flightInvoiceAmounts({ ...flight, levyAmount: 650 }),
    Error,
    "need review",
  );
  assertThrows(
    () => flightInvoiceAmounts({ ...flight, splitGross: 0 }),
    Error,
    "need review",
  );
});
