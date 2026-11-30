export const MAX_BANK_IMPORT_ROWS = 1000;
export const MAX_BANK_IMPORT_FILE_SIZE = 2 * 1024 * 1024;

export interface ParsedBankCsv {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

export interface BankCsvMapping {
  dateColumn: number | null;
  descriptionColumn: number | null;
  referenceColumn: number | null;
  amountMode: 'single' | 'debit-credit';
  amountColumn: number | null;
  debitColumn: number | null;
  creditColumn: number | null;
  typeColumn: number | null;
  dateFormat: 'auto' | 'ymd' | 'dmy' | 'mdy';
  positiveDirection: 'MONEY_IN' | 'MONEY_OUT';
}

export interface MappedBankTransaction {
  transactionDate: string;
  name: string;
  description: string;
  reference?: string;
  type: 'MONEY_IN' | 'MONEY_OUT';
  amount: number;
}

export interface BankCsvPreview {
  transactions: MappedBankTransaction[];
  errors: Array<{ row: number; message: string }>;
  rows: Array<{ row: number; transaction?: MappedBankTransaction; error?: string }>;
}

export function parseBankCsv(source: string): ParsedBankCsv {
  if (source.length > MAX_BANK_IMPORT_FILE_SIZE)
    throw new Error('CSV files must be 2 MB or smaller.');
  const text = source.replace(/^\uFEFF/, '');
  const delimiter = detectDelimiter(text);
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;

  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (quoted) quoted = false;
      else if (!field) quoted = true;
      else field += character;
    } else if (character === delimiter && !quoted) {
      record.push(field.trim());
      field = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && text[index + 1] === '\n') index++;
      record.push(field.trim());
      if (record.some((value) => value !== '')) records.push(record);
      record = [];
      field = '';
    } else field += character;
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted field.');
  record.push(field.trim());
  if (record.some((value) => value !== '')) records.push(record);
  if (records.length < 2)
    throw new Error('The CSV must include a header and at least one transaction.');

  const headers = uniqueHeaders(records[0]!);
  if (headers.length < 2) throw new Error('The CSV must contain at least two columns.');
  if (headers.length > 100) throw new Error('The CSV may contain no more than 100 columns.');
  const rows = records.slice(1);
  if (rows.length > MAX_BANK_IMPORT_ROWS)
    throw new Error(`Import up to ${MAX_BANK_IMPORT_ROWS} transactions per file.`);
  if (rows.some((row) => row.length > 100))
    throw new Error('The CSV contains a row with more than 100 columns.');
  return { headers, rows, delimiter };
}

export function guessBankCsvMapping(headers: string[]): BankCsvMapping {
  const normalized = headers.map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const find = (...aliases: string[]) => normalized.findIndex((header) => aliases.includes(header));
  const debitColumn = find('debit', 'debitamount', 'withdrawal', 'withdrawals', 'moneyout');
  const creditColumn = find('credit', 'creditamount', 'deposit', 'deposits', 'moneyin');
  const amountColumn = find('amount', 'transactionamount', 'value');
  const amountMode =
    debitColumn >= 0 && creditColumn >= 0 && amountColumn < 0 ? 'debit-credit' : 'single';

  return {
    dateColumn: firstFound(
      find('date', 'transactiondate', 'bookingdate', 'valuedate', 'posteddate'),
    ),
    descriptionColumn: firstFound(
      find('description', 'details', 'narration', 'memo', 'transactiondescription', 'payee'),
    ),
    referenceColumn: firstFound(find('reference', 'ref', 'transactionid', 'id')),
    amountMode,
    amountColumn: amountColumn >= 0 ? amountColumn : null,
    debitColumn: debitColumn >= 0 ? debitColumn : null,
    creditColumn: creditColumn >= 0 ? creditColumn : null,
    typeColumn: firstFound(find('type', 'direction', 'transactiontype', 'drcr', 'flow')),
    dateFormat: 'auto',
    positiveDirection: 'MONEY_IN',
  };
}

export function previewBankCsv(csv: ParsedBankCsv, mapping: BankCsvMapping): BankCsvPreview {
  const missingMapping =
    mapping.dateColumn === null
      ? 'Choose the transaction date column.'
      : mapping.descriptionColumn === null
        ? 'Choose the description column.'
        : mapping.amountMode === 'single' && mapping.amountColumn === null
          ? 'Choose the amount column.'
          : mapping.amountMode === 'debit-credit' &&
              (mapping.debitColumn === null || mapping.creditColumn === null)
            ? 'Choose both debit and credit columns.'
            : null;
  if (missingMapping)
    return { transactions: [], errors: [{ row: 0, message: missingMapping }], rows: [] };

  const transactions: MappedBankTransaction[] = [];
  const errors: BankCsvPreview['errors'] = [];
  const rows: BankCsvPreview['rows'] = [];
  csv.rows.forEach((row, index) => {
    const rowNumber = index + 2;
    try {
      const dateValue = row[mapping.dateColumn!] ?? '';
      const description = (row[mapping.descriptionColumn!] ?? '').trim();
      if (!description) throw new Error('Description is empty.');
      if (description.length > 240) throw new Error('Description exceeds the 240 character limit.');
      const transactionDate = parseBankDate(dateValue, mapping.dateFormat);
      let amount: number;
      let type: MappedBankTransaction['type'];

      if (mapping.amountMode === 'debit-credit') {
        const debit = parseBankAmount(row[mapping.debitColumn!] ?? '');
        const credit = parseBankAmount(row[mapping.creditColumn!] ?? '');
        if (debit < 0 || credit < 0)
          throw new Error('Debit and credit columns must contain non-negative amounts.');
        if (debit > 0 && credit > 0)
          throw new Error('A row cannot contain both a debit and a credit amount.');
        if (debit === 0 && credit === 0) throw new Error('Debit and credit amounts are both zero.');
        amount = debit || credit;
        type = debit > 0 ? 'MONEY_OUT' : 'MONEY_IN';
      } else {
        const signedAmount = parseBankAmount(row[mapping.amountColumn!] ?? '');
        amount = Math.abs(signedAmount);
        const direction = mapping.typeColumn === null ? '' : (row[mapping.typeColumn] ?? '');
        type = direction.trim()
          ? parseBankDirection(direction)
          : signedAmount < 0
            ? 'MONEY_OUT'
            : mapping.positiveDirection;
      }

      if (!Number.isFinite(amount) || amount < 0.01 || amount >= 1e15)
        throw new Error('Amount must be greater than zero and within the supported range.');
      const reference =
        mapping.referenceColumn === null
          ? undefined
          : (row[mapping.referenceColumn] ?? '').trim() || undefined;
      if (reference && reference.length > 100)
        throw new Error('Reference exceeds the 100 character limit.');
      const transaction = {
        transactionDate,
        name: description.slice(0, 160),
        description,
        reference,
        type,
        amount,
      } satisfies MappedBankTransaction;
      transactions.push(transaction);
      rows.push({ row: rowNumber, transaction });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Invalid transaction row.';
      errors.push({
        row: rowNumber,
        message,
      });
      rows.push({ row: rowNumber, error: message });
    }
  });
  return { transactions, errors, rows };
}

function firstFound(index: number) {
  return index < 0 ? null : index;
}

function uniqueHeaders(values: string[]) {
  const seen = new Map<string, number>();
  return values.map((value, index) => {
    const base = value.trim() || `Column ${index + 1}`;
    const key = base.toLowerCase();
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return count === 1 ? base : `${base} (${count})`;
  });
}

function detectDelimiter(text: string) {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const candidates = [',', ';', '\t'];
  let best = ',';
  let maxCount = 0;
  for (const candidate of candidates) {
    let count = 0;
    let quoted = false;
    for (let index = 0; index < firstLine.length; index++) {
      const character = firstLine[index]!;
      if (character === '"') {
        if (quoted && firstLine[index + 1] === '"') index++;
        else quoted = !quoted;
      } else if (character === candidate && !quoted) count++;
    }
    if (count > maxCount) {
      best = candidate;
      maxCount = count;
    }
  }
  return best;
}

function parseBankAmount(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return Number.NaN;
  const parenthesized = /^\(.*\)$/.test(trimmed);
  let normalized = trimmed.replace(/[^\d,.-]/g, '');
  const comma = normalized.lastIndexOf(',');
  const period = normalized.lastIndexOf('.');
  if (comma >= 0 && period >= 0) {
    normalized =
      comma > period
        ? normalized.replace(/\./g, '').replace(',', '.')
        : normalized.replace(/,/g, '');
  } else if (comma >= 0) {
    normalized = /,\d{1,2}$/.test(normalized)
      ? normalized.replace(',', '.')
      : normalized.replace(/,/g, '');
  }
  const amount = Number(normalized);
  return parenthesized ? -Math.abs(amount) : amount;
}

function parseBankDirection(value: string): MappedBankTransaction['type'] {
  const direction = value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (
    [
      'moneyin',
      'in',
      'incoming',
      'credit',
      'cr',
      'deposit',
      'receipt',
      'received',
      'income',
    ].includes(direction)
  )
    return 'MONEY_IN';
  if (
    ['moneyout', 'out', 'outgoing', 'debit', 'dr', 'withdrawal', 'payment', 'expense'].includes(
      direction,
    )
  )
    return 'MONEY_OUT';
  throw new Error(`Unrecognized transaction direction "${value}".`);
}

function parseBankDate(value: string, format: BankCsvMapping['dateFormat']) {
  const source = value.trim();
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[T\s])/.exec(source);
  if (iso) return formatDateParts(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  if (/^\d{5}$/.test(source)) {
    const excelDate = new Date(Date.UTC(1899, 11, 30) + Number(source) * 86_400_000);
    return excelDate.toISOString().slice(0, 10);
  }

  const numeric = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(source);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[2]);
    const year = Number(numeric[3]);
    let day: number;
    let month: number;
    if (format === 'dmy' || (format === 'auto' && first > 12)) {
      day = first;
      month = second;
    } else if (format === 'mdy' || (format === 'auto' && second > 12)) {
      month = first;
      day = second;
    } else if (format === 'ymd') {
      throw new Error('Date does not match the selected year-month-day format.');
    } else {
      throw new Error('Date is ambiguous; select day/month/year or month/day/year.');
    }
    return formatDateParts(year, month, day);
  }

  const parsed = new Date(source);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid date "${source}".`);
  return formatDateParts(parsed.getFullYear(), parsed.getMonth() + 1, parsed.getDate());
}

function formatDateParts(year: number, month: number, day: number) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    throw new Error('Date is outside the valid calendar range.');
  return date.toISOString().slice(0, 10);
}
