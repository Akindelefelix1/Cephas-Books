type PaymentTerm = { label: string; days: number };

export function invoicePaymentTermForDays(days: number): PaymentTerm {
  return days === 0 ? { label: 'Due on Receipt', days } : { label: `Net ${days}`, days };
}
