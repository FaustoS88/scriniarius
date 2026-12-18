// A value read from a bill, as the API sends it in the document's `bill` field.
export interface BillField {
  name: string;
  // The normalized value: integer cents for money, ISO for dates, a plain number for the rest
  value: string;
  // The text as printed, used for the page highlight
  raw: string;
  page: number;
  confirmed: boolean;
}

export interface BillCheck {
  name: string;
  ok: boolean;
}

export interface BillReading {
  fields: BillField[];
  checks: BillCheck[];
}

const LABELS: Record<string, string> = {
  invoice: 'Invoice no.',
  issued: 'Issued',
  due: 'Due',
  periodStart: 'Period from',
  periodEnd: 'Period to',
  subtotal: 'Subtotal',
  tax: 'VAT',
  taxRate: 'VAT rate',
  total: 'Total',
  consumption: 'Consumption',
};

const MONEY = new Set(['subtotal', 'tax', 'total']);

export function billLabel(name: string): string {
  return LABELS[name] ?? name;
}

export function billText(field: BillField): string {
  if (MONEY.has(field.name)) return `${field.raw} €`;
  if (field.name === 'taxRate') return `${field.raw}%`;
  if (field.name === 'consumption') return `${field.raw} kWh`;
  return field.raw;
}
