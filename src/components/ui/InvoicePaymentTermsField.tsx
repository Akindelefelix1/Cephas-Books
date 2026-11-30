type PaymentTerm = { label: string; days: number };

const presets: PaymentTerm[] = [
  { label: 'Due on Receipt', days: 0 },
  { label: 'Cash on Delivery (COD)', days: 0 },
  { label: 'Cash in Advance (CIA)', days: 0 },
  { label: 'Net 7', days: 7 },
  { label: 'Net 15', days: 15 },
  { label: 'Net 30', days: 30 },
  { label: 'Net 45', days: 45 },
  { label: 'Net 60', days: 60 },
  { label: 'Net 90', days: 90 },
  { label: '1/10 Net 30', days: 30 },
  { label: '2/10 Net 30', days: 30 },
  { label: '2/15 Net 45', days: 45 },
];

export function InvoicePaymentTermsField({
  value,
  onChange,
}: {
  value: PaymentTerm;
  onChange: (term: PaymentTerm) => void;
}) {
  const isPreset = presets.some((term) => term.label === value.label);
  return (
    <div className="invoice-payment-terms full">
      <label>
        Invoice payment terms
        <select
          aria-label="Invoice payment terms"
          value={isPreset ? value.label : 'CUSTOM'}
          onChange={(event) => {
            const preset = presets.find((term) => term.label === event.target.value);
            onChange(preset ?? { label: '', days: value.days });
          }}
        >
          <optgroup label="Immediate payment">
            {presets.slice(0, 3).map((term) => (
              <option key={term.label}>{term.label}</option>
            ))}
          </optgroup>
          <optgroup label="Standard credit">
            {presets.slice(3, 9).map((term) => (
              <option key={term.label}>{term.label}</option>
            ))}
          </optgroup>
          <optgroup label="Early-payment discount">
            {presets.slice(9).map((term) => (
              <option key={term.label}>{term.label}</option>
            ))}
          </optgroup>
          <option value="CUSTOM">Custom payment terms</option>
        </select>
      </label>
      {!isPreset && (
        <div className="invoice-payment-terms__custom">
          <label>
            Custom arrangement
            <input
              aria-label="Custom payment arrangement"
              maxLength={120}
              required
              value={value.label}
              onChange={(event) => onChange({ ...value, label: event.target.value })}
              placeholder="Describe the payment arrangement"
            />
          </label>
          <label>
            Due after (calendar days)
            <input
              aria-label="Custom payment period in days"
              type="number"
              min="0"
              max="3650"
              step="1"
              required
              value={value.days}
              onChange={(event) => onChange({ ...value, days: Number(event.target.value) })}
            />
          </label>
        </div>
      )}
      <input type="hidden" name="paymentTerms" value={value.label} />
      <input type="hidden" name="paymentTermsDays" value={value.days} />
      <small className="field-hint">
        Early-payment discounts are shown on the invoice; the due date follows the Net period.
      </small>
    </div>
  );
}
