// The manual review workflow starts at midnight on 1 December in Bendigo.
export const usesManualInvoiceReview = (start: string) =>
  Date.parse(start) >= Date.parse('2026-12-01T00:00:00+11:00');
