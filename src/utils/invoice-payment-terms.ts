export type InvoicePaymentTerm = { label: string; days: number; custom: boolean };

export function invoicePaymentTermForDays(days: number): InvoicePaymentTerm {
  if (days === 0) return { label: 'Due on Receipt', days, custom: false };
  const isStandardTerm = [7, 15, 30, 45, 60, 90].includes(days);
  return { label: `Net ${days}`, days, custom: !isStandardTerm };
}

export function invoicePaymentTermsLabel(invoice: {
  paymentTerms?: string | null;
  paymentTermsDays?: number | null;
  issueDate: string;
  dueDate: string;
}): string {
  if (invoice.paymentTerms?.trim()) return invoice.paymentTerms;
  const issueDate = new Date(`${invoice.issueDate.slice(0, 10)}T00:00:00.000Z`);
  const dueDate = new Date(`${invoice.dueDate.slice(0, 10)}T00:00:00.000Z`);
  const calculatedDays = Number.isInteger(invoice.paymentTermsDays)
    ? invoice.paymentTermsDays!
    : Number.isNaN(issueDate.getTime()) || Number.isNaN(dueDate.getTime())
      ? 30
      : Math.round((dueDate.getTime() - issueDate.getTime()) / 86_400_000);
  const days = Math.min(3650, Math.max(0, calculatedDays));
  return days === 0 ? 'Due on Receipt' : `Net ${days}`;
}
