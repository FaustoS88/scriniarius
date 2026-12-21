// Turns the confirmed fields of the bills into three short lists: what is due, what changed
// from the previous bill, and what does not add up. Nothing here reads the bill text again.
import {
  fieldValue,
  type BillField,
  type BillFieldName,
  type BillReading,
} from './bill';

export interface BillReviewDocument {
  id: string;
  title?: string;
  bill?: BillReading;
  sha256?: string;
}

export interface BillReviewEvidence {
  documentId: string;
  title: string;
  page: number;
  quote: string;
  sha256?: string;
}

export interface BillReviewItem {
  id: string;
  text: string;
  evidence: BillReviewEvidence[];
}

export interface BillReviewReport {
  todo: BillReviewItem[];
  changed: BillReviewItem[];
  doesNotAddUp: BillReviewItem[];
}

function confirmed(
  doc: BillReviewDocument,
  name: BillFieldName,
): BillField | undefined {
  const field = doc.bill && fieldValue(doc.bill, name);
  return field?.confirmed ? field : undefined;
}

function evidence(
  doc: BillReviewDocument,
  field: BillField,
): BillReviewEvidence {
  return {
    documentId: doc.id,
    title: doc.title ?? 'Untitled',
    page: field.page,
    quote: field.raw,
    ...(doc.sha256 ? { sha256: doc.sha256 } : {}),
  };
}

function money(cents: number): string {
  return `€${(cents / 100).toFixed(2)}`;
}

function kwh(milli: number): string {
  return `${(milli / 1000).toFixed(3)} kWh`;
}

function percent(from: number, to: number): string {
  if (from === 0) return '';
  const value = ((to - from) / from) * 100;
  return ` (${value > 0 ? '+' : ''}${value.toFixed(1)}%)`;
}

function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function daysFrom(iso: string, today: Date): number {
  const day = localDay(today);
  return Math.round(
    (Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) /
      86400000,
  );
}

function dueText(due: BillField, today: Date): string {
  const days = daysFrom(due.value, today);
  if (days < 0) return `This bill was due on ${due.raw}, ${-days} days ago.`;
  if (days === 0) return `This bill is due today, ${due.raw}.`;
  return `This bill is due in ${days} days, on ${due.raw}.`;
}

function addSameBillChanges(
  changed: BillReviewItem[],
  previous: BillReviewDocument,
  current: BillReviewDocument,
): void {
  for (const name of ['total', 'consumption'] as const) {
    const before = confirmed(previous, name);
    const after = confirmed(current, name);
    if (!before || !after || before.value === after.value) continue;
    const from = Number(before.value);
    const to = Number(after.value);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const text =
      name === 'total'
        ? `The total went from ${money(from)} to ${money(to)}${percent(from, to)}.`
        : `Consumption went from ${kwh(from * 1000)} to ${kwh(to * 1000)}${percent(from, to)}.`;
    changed.push({
      id: `changed-${name}-${current.id}`,
      text,
      evidence: [evidence(previous, before), evidence(current, after)],
    });
  }

  for (const name of [
    'energyPriceP1',
    'energyPriceP2',
    'energyPriceP3',
  ] as const) {
    const before = confirmed(previous, name);
    const after = confirmed(current, name);
    if (!before || !after || before.value === after.value) continue;
    const from = Number(before.value);
    const to = Number(after.value);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const period = name.slice(-2);
    changed.push({
      id: `changed-price-${name}-${current.id}`,
      text: `The ${period} energy price ${to > from ? 'rose' : 'fell'} from ${before.raw} to ${after.raw} €/kWh${percent(from, to)}.`,
      evidence: [evidence(previous, before), evidence(current, after)],
    });
  }
}

function addBrokenCheck(
  doesNotAddUp: BillReviewItem[],
  doc: BillReviewDocument,
  checkName: 'total' | 'tax' | 'detail' | 'consumption',
  calculated: string,
): void {
  const subtotal = confirmed(doc, 'subtotal');
  const tax = confirmed(doc, 'tax');
  const taxRate = confirmed(doc, 'taxRate');
  const total = confirmed(doc, 'total');
  const consumption = confirmed(doc, 'consumption');
  let text: string | undefined;
  let fields: BillField[] = [];

  if (checkName === 'total' && subtotal && tax && total) {
    text = `Subtotal plus VAT is ${money(Number(calculated))}, but the invoice total says ${money(Number(total.value))}.`;
    fields = [subtotal, tax, total];
  } else if (checkName === 'tax' && subtotal && tax && taxRate) {
    text = `At ${taxRate.value}% the VAT on ${money(Number(subtotal.value))} is ${money(Number(calculated))}, but the invoice says ${money(Number(tax.value))}.`;
    fields = [subtotal, taxRate, tax];
  } else if (checkName === 'detail' && subtotal) {
    text = `The detail lines do not add up to the subtotal of ${money(Number(subtotal.value))}.`;
    fields = [subtotal];
  } else if (checkName === 'consumption' && consumption) {
    text = `The energy lines do not add up to the stated consumption of ${kwh(Number(consumption.value) * 1000)}.`;
    fields = [consumption];
  }
  if (!text) return;

  doesNotAddUp.push({
    id: `check-${doc.id}-${checkName}`,
    text,
    evidence: fields.map((field) => evidence(doc, field)),
  });
}

export function buildBillReview(
  documents: BillReviewDocument[],
  today: Date = new Date(),
): BillReviewReport {
  const todo: BillReviewItem[] = [];
  const changed: BillReviewItem[] = [];
  const doesNotAddUp: BillReviewItem[] = [];

  for (const doc of documents) {
    const due = confirmed(doc, 'due');
    if (due) {
      todo.push({
        id: `due-${doc.id}`,
        text: dueText(due, today),
        evidence: [evidence(doc, due)],
      });
    }

    for (const check of doc.bill?.checks ?? []) {
      if (!check.ok && check.calculated !== undefined)
        addBrokenCheck(doesNotAddUp, doc, check.name, check.calculated);
    }
  }
  todo.sort((a, b) => a.id.localeCompare(b.id));

  const groups = new Map<string, BillReviewDocument[]>();
  for (const doc of documents) {
    const supplier = confirmed(doc, 'supplier');
    const issued = confirmed(doc, 'issued');
    if (!supplier || !issued) continue;
    const group = groups.get(supplier.value) ?? [];
    group.push(doc);
    groups.set(supplier.value, group);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => {
      const issuedA = confirmed(a, 'issued')?.value ?? '';
      const issuedB = confirmed(b, 'issued')?.value ?? '';
      return issuedA.localeCompare(issuedB) || a.id.localeCompare(b.id);
    });
    for (let i = 1; i < group.length; i++) {
      addSameBillChanges(changed, group[i - 1], group[i]);
    }
  }

  const byInvoice = new Map<string, BillReviewDocument[]>();
  const duplicateKey = new Map<
    string,
    { invoice: string; supplier: string; year: string }
  >();
  for (const doc of documents) {
    const invoice = confirmed(doc, 'invoice');
    const supplier = confirmed(doc, 'supplier');
    const issued = confirmed(doc, 'issued');
    if (!invoice || !supplier || !issued) continue;
    const year = issued.value.slice(0, 4);
    const key = `${supplier.value}\u0000${invoice.value}\u0000${year}`;
    const seen = byInvoice.get(key) ?? [];
    seen.push(doc);
    byInvoice.set(key, seen);
    duplicateKey.set(key, {
      invoice: invoice.value,
      supplier: supplier.value,
      year,
    });
  }
  for (const [key, seen] of byInvoice) {
    if (seen.length < 2) continue;
    const { invoice, supplier, year } = duplicateKey.get(key)!;
    doesNotAddUp.push({
      id: `duplicate-${supplier}-${year}-${invoice}`,
      text: `Invoice number ${invoice} from ${supplier} appears more than once in ${year}.`,
      evidence: seen
        .map((doc) => confirmed(doc, 'invoice'))
        .filter((field): field is BillField => Boolean(field))
        .map((field, index) => evidence(seen[index], field)),
    });
  }

  return { todo, changed, doesNotAddUp };
}
