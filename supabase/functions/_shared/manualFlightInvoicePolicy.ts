const settingKeys = {
  manualFlightPostingEnabled: 'manual_flight_posting_enabled',
  manualFlightCreditEnabled: 'manual_flight_credit_enabled',
  manualFlightDeliveryEnabled: 'manual_flight_delivery_enabled',
  flightInvoiceStatusSyncEnabled: 'flight_invoice_status_sync_enabled',
} as const;

export function parseFlightInvoiceSettings(settings: Record<string, unknown>) {
  const updates: Record<string, boolean | number> = {};
  for (const [formKey, column] of Object.entries(settingKeys)) {
    const value = settings[formKey];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') throw new Error('Choose which flight invoice actions are allowed.');
    updates[column] = value;
  }
  const dueDays = settings.flightInvoiceDueDays;
  if (dueDays !== undefined) {
    if (typeof dueDays !== 'number' || !Number.isInteger(dueDays) || dueDays < 0 || dueDays > 90) {
      throw new Error('Enter a whole number from 0 to 90 for flight invoice payment terms.');
    }
    updates.flight_invoice_due_days = dueDays;
  }
  return updates;
}

export type ManualFlightInvoicePolicy = ReturnType<typeof readFlightInvoicePolicy>;

export function readFlightInvoicePolicy(settings?: Record<string, unknown>) {
  return {
    postingEnabled: settings?.manual_flight_posting_enabled !== false,
    creditEnabled: settings?.manual_flight_credit_enabled !== false,
    deliveryEnabled: settings?.manual_flight_delivery_enabled !== false,
    statusSyncEnabled: settings?.flight_invoice_status_sync_enabled !== false,
    dueDays: Number(settings?.flight_invoice_due_days ?? 0),
  };
}

export function flightInvoiceDueDate(issueDay: string, dueDays: number) {
  const date = new Date(`${issueDay}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + dueDays);
  return date.toISOString().slice(0, 10);
}
