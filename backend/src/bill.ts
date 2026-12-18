// Reads the few values needed from a bill whose text is already available.
// A value is confirmed by a second reader or by the bill's own arithmetic; nothing else is confirmed.

export type BillFieldName =
  | 'invoice'
  | 'issued'
  | 'due'
  | 'periodStart'
  | 'periodEnd'
  | 'subtotal'
  | 'tax'
  | 'taxRate'
  | 'total'
  | 'consumption'
  | 'supplier'
  | 'energyPriceP1'
  | 'energyPriceP2'
  | 'energyPriceP3';

export interface BillField {
  name: BillFieldName;
  // The normalized value: integer cents for money, ISO for dates, a plain number for the rest
  value: string;
  // The text to find in the PDF, as printed
  raw: string;
  // 1-based page where the value was read
  page: number;
  confirmed: boolean;
}

export interface BillCheck {
  name: 'total' | 'tax' | 'detail' | 'consumption';
  ok: boolean;
  // What the check computed: integer cents for total, tax and detail; thousandths of a kWh for consumption
  calculated?: string;
}

export interface BillReading {
  fields: BillField[];
  checks: BillCheck[];
}

// Words on the label of a field. Tika loses the columns, so this is only a guard that the
// printed value appears in a bill that talks about the field, not proof that the two sit together.
const ANCHORS: Record<BillFieldName, RegExp> = {
  invoice: /factura/i,
  issued: /emisi[oó]n/i,
  due: /vencimiento|fecha de cargo|fecha límite de pago/i,
  periodStart: /periodo de consumo/i,
  periodEnd: /periodo de consumo/i,
  subtotal: /base imponible/i,
  tax: /\biva\b|impuestos/i,
  taxRate: /\biva\b|impuestos/i,
  total: /importe factura|total a pagar|total factura|total importe factura/i,
  consumption: /consumo total/i,
  supplier: /NOBE SOLUCIONES|DIGI Spain Telecom/i,
  energyPriceP1: /término de energía activa/i,
  energyPriceP2: /término de energía activa/i,
  energyPriceP3: /término de energía activa/i,
};

interface Found {
  match: RegExpMatchArray;
  page: number;
}

function find(pages: string[], patterns: RegExp[]): Found | undefined {
  for (const pattern of patterns) {
    for (let i = 0; i < pages.length; i++) {
      const match = pages[i].match(pattern);
      if (match) return { match, page: i + 1 };
    }
  }
  return undefined;
}

// Amounts in these bills use a comma for the decimal part, sometimes with a space after it.
function numberValue(raw: string): number | undefined {
  let value = raw.replace(/[€%\s]/g, '');
  if (!value) return undefined;
  if (value.includes(',')) value = value.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(value)) value = value.replace(/\./g, '');
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function cents(raw: string): number | undefined {
  const n = numberValue(raw);
  return n === undefined ? undefined : Math.round(n * 100);
}

function iso(raw: string): string | undefined {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw);
  if (!m) return undefined;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  )
    return undefined;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function field(
  pages: string[],
  name: BillFieldName,
  patterns: RegExp[],
  normalize: (raw: string) => string | undefined,
  group = 1,
): BillField | undefined {
  const found = find(pages, patterns);
  if (!found) return undefined;
  const raw = found.match[group]?.trim();
  if (!raw) return undefined;
  const value = normalize(raw);
  if (value === undefined) return undefined;
  return { name, value, raw, page: found.page, confirmed: false };
}

// The amount at the end of a detail line. Walking back from the euro sign is linear, where
// an unanchored regular expression could retry inside a long run of digits.
function trailingAmount(line: string): string | undefined {
  const trimmed = line.trimEnd();
  if (!trimmed.endsWith('€')) return undefined;
  let i = trimmed.length - 2;
  while (i >= 0 && (trimmed[i] === ' ' || trimmed[i] === '\t')) i--;
  if (i < 0 || !/\d/.test(trimmed[i])) return undefined;
  const end = i + 1;
  while (i >= 0 && /[\d.,]/.test(trimmed[i])) i--;
  let start = i + 1;
  if (i >= 0 && trimmed[i] === '-') start = i;
  const token = trimmed.slice(start, end);
  return /^-?\d[\d.,]*$/.test(token) ? token : undefined;
}

// The amounts of the detail lines, when the bill prints such a detail.
function detailCents(pages: string[]): number | undefined {
  const text = pages.join('\n');
  const start = text.indexOf('DETALLE DE LA FACTURA');
  if (start >= 0) {
    const end = text.indexOf('Base imponible', start);
    if (end < 0) return undefined;
    let sum = 0;
    let count = 0;
    for (const line of text.slice(start, end).split('\n')) {
      if (!line.includes('€/') && !line.includes('%')) continue;
      const token = trailingAmount(line);
      if (!token) continue;
      const v = cents(token);
      if (v !== undefined) {
        sum += v;
        count++;
      }
    }
    return count ? sum : undefined;
  }
  // DIGI prints one "Total sin impuestos" for each service.
  const matches = [...text.matchAll(/Total sin impuestos\s+([\d.,]+)\s*€/g)];
  if (matches.length === 0) return undefined;
  let sum = 0;
  for (const m of matches) {
    const v = cents(m[1]);
    if (v === undefined) return undefined;
    sum += v;
  }
  return sum;
}

// The kilowatt hours on the energy-term lines: these sum to the stated consumption.
function consumptionLines(
  pages: string[],
): { sum: number; count: number } | undefined {
  let sum = 0;
  let count = 0;
  for (const page of pages) {
    for (const line of page.split('\n')) {
      const m = /Término de Energía Activa: P\d\s+(-?[\d.,]+)\s*kWh/.exec(
        line.replace(/\s+/g, ' '),
      );
      if (!m) continue;
      const v = numberValue(m[1]);
      if (v !== undefined) {
        sum += Math.round(v * 1000);
        count++;
      }
    }
  }
  return count ? { sum, count } : undefined;
}

// The last energy-term price printed for each toll period; a bill that changes its prices
// prints the old rate and then the new one.
function energyPrices(pages: string[]): BillField[] {
  const last: Record<string, { raw: string; page: number }> = {};
  pages.forEach((text, i) => {
    for (const line of text.split('\n')) {
      const m =
        /Término de Energía Activa: P([123])\s+-?[\d.,]+\s*kWh\s+([\d.,]+)\s*€\/kWh/.exec(
          line.replace(/\s+/g, ' '),
        );
      if (m) last[m[1]] = { raw: m[2].trim(), page: i + 1 };
    }
  });
  const fields: BillField[] = [];
  for (const p of ['1', '2', '3']) {
    const found = last[p];
    if (!found) continue;
    const value = numberValue(found.raw);
    if (value === undefined) continue;
    fields.push({
      name: `energyPriceP${p}` as BillFieldName,
      value: String(value),
      raw: found.raw,
      page: found.page,
      confirmed: false,
    });
  }
  return fields;
}

// Returns the bill's readable values with their page and arithmetic checks. `otherText` is the
// independent text of a second reader, if there is one.
export function readBill(
  pages: string[],
  otherText?: string,
): BillReading | undefined {
  if (pages.length === 0) return undefined;

  const fields: BillField[] = [];

  const add = (f: BillField | undefined) => {
    if (f) fields.push(f);
  };

  add(
    field(
      pages,
      'invoice',
      [/N[º°] Factura:\s+([A-Z0-9._/-]+)/i, /Número:\s+([A-Z0-9._/-]+)/i],
      (raw) => raw.toUpperCase().replace(/[.,;:]+$/, ''),
    ),
  );
  add(
    field(
      pages,
      'issued',
      [
        /Fecha emisión factura:\s+(\d{2}\/\d{2}\/\d{4})/i,
        /Fecha de emisión\s+(\d{2}\/\d{2}\/\d{4})/i,
      ],
      iso,
    ),
  );
  add(
    field(
      pages,
      'due',
      [
        /Fecha de cargo\/fecha límite de pago:\s+(\d{2}\/\d{2}\/\d{4})/i,
        /Fecha de vencimiento\s+(\d{2}\/\d{2}\/\d{4})/i,
      ],
      iso,
    ),
  );
  const period = find(pages, [
    /Periodo de consumo:?\s+(?:Del\s+)?(\d{2}\/\d{2}\/\d{4})\s+(?:al|-)\s+(\d{2}\/\d{2}\/\d{4})/i,
  ]);
  if (period) {
    const start = iso(period.match[1]);
    const end = iso(period.match[2]);
    if (start && end) {
      fields.push(
        {
          name: 'periodStart',
          value: start,
          raw: period.match[1],
          page: period.page,
          confirmed: false,
        },
        {
          name: 'periodEnd',
          value: end,
          raw: period.match[2],
          page: period.page,
          confirmed: false,
        },
      );
    }
  }
  add(
    field(
      pages,
      'subtotal',
      [
        /Base imponible\s+([\d.,]+)\s*€/i,
        /IMPORTE \(base imponible\)\s+([\d.,]+)\s*€/i,
      ],
      (raw) => cents(raw)?.toString(),
    ),
  );
  add(
    field(
      pages,
      'total',
      [
        /IMPORTE FACTURA:\s+([\d.,]+)\s*€/i,
        /Total a pagar \(Impuestos incluidos\):[ \t]*([0-9][0-9.,]*(?:[ \t]+[0-9][0-9.,]*)*)[ \t]*€/i,
        /TOTAL FACTURA \(imp\. incl\.\)\s+([\d.,]+)\s*€/i,
        /TOTAL IMPORTE FACTURA\s+([\d.,]+)\s*€/i,
      ],
      (raw) => cents(raw)?.toString(),
    ),
  );

  const iva = find(pages, [
    /\bIVA\s*\(([\d.,]+)%\)\s+([\d.,]+)\s*€/i,
    /IMPUESTOS\s*\(([\d.,]+)%\s*IVA\)\s+([\d.,]+)\s*€/i,
  ]);
  if (iva) {
    const taxRate = numberValue(iva.match[1]);
    const tax = cents(iva.match[2]);
    if (taxRate !== undefined && tax !== undefined) {
      fields.push(
        {
          name: 'taxRate',
          value: String(taxRate),
          raw: iva.match[1],
          page: iva.page,
          confirmed: false,
        },
        {
          name: 'tax',
          value: tax.toString(),
          raw: iva.match[2],
          page: iva.page,
          confirmed: false,
        },
      );
    }
  }
  add(
    field(pages, 'consumption', [/Consumo total:\s+([\d.,]+)\s*kWh/i], (raw) =>
      numberValue(raw)?.toString(),
    ),
  );

  add(
    field(
      pages,
      'supplier',
      [/(NOBE SOLUCIONES Y ENERG[IÍ]A)/i, /(DIGI\s+Spain\s+Telecom)/i],
      (raw) => (raw.toLowerCase().includes('digi') ? 'DIGI' : 'NOBE'),
    ),
  );
  fields.push(...energyPrices(pages));

  if (!fields.some((f) => f.name === 'total')) return undefined;

  const byName = (name: BillFieldName) => fields.find((f) => f.name === name);
  const total = Number(byName('total')?.value);
  const subtotal = Number(byName('subtotal')?.value);
  const tax = Number(byName('tax')?.value);
  const taxRate = Number(byName('taxRate')?.value);
  const consumption = Number(byName('consumption')?.value);
  const checks: BillCheck[] = [];

  if (
    Number.isFinite(total) &&
    Number.isFinite(subtotal) &&
    Number.isFinite(tax)
  ) {
    const calculated = subtotal + tax;
    const ok = calculated === total;
    checks.push({ name: 'total', ok, calculated: String(calculated) });
    if (ok) {
      for (const f of fields)
        if (['total', 'subtotal', 'tax'].includes(f.name)) f.confirmed = true;
    }
  }
  if (
    Number.isFinite(subtotal) &&
    Number.isFinite(tax) &&
    Number.isFinite(taxRate)
  ) {
    // A printed base is rounded; a bill that takes VAT from the gross can differ by one cent.
    const calculated = Math.round((subtotal * taxRate) / 100);
    const ok = Math.abs(calculated - tax) <= 1;
    checks.push({ name: 'tax', ok, calculated: String(calculated) });
    if (ok)
      for (const f of fields)
        if (['tax', 'taxRate'].includes(f.name)) f.confirmed = true;
  }
  const detail = detailCents(pages);
  if (detail !== undefined && Number.isFinite(subtotal)) {
    const ok = detail === subtotal;
    checks.push({ name: 'detail', ok, calculated: String(detail) });
    if (ok) {
      const f = byName('subtotal');
      if (f) f.confirmed = true;
    }
  }
  const used = consumptionLines(pages);
  if (used !== undefined && Number.isFinite(consumption)) {
    const ok =
      Math.abs(used.sum - Math.round(consumption * 1000)) <= used.count / 2;
    checks.push({
      name: 'consumption',
      ok,
      calculated: String(used.sum),
    });
    const f = byName('consumption');
    if (ok && f) f.confirmed = true;
  }

  if (otherText) {
    // Tika puts non-breaking spaces between words; compare on plain single spaces.
    const other = otherText.replace(/\s+/g, ' ');
    for (const f of fields) {
      if (!ANCHORS[f.name].test(other)) continue;
      const money = ['subtotal', 'tax', 'total'].includes(f.name);
      const suffix =
        f.name === 'taxRate'
          ? '\\s*%'
          : f.name === 'consumption'
            ? '\\s*kwh'
            : f.name.startsWith('energyPrice')
              ? '\\s*€/kwh'
              : money
                ? '\\s*€'
                : '';
      const escaped = f.raw
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s*');
      const numeric = [
        'subtotal',
        'tax',
        'taxRate',
        'total',
        'consumption',
        'energyPriceP1',
        'energyPriceP2',
        'energyPriceP3',
      ].includes(f.name);
      const date = ['issued', 'due', 'periodStart', 'periodEnd'].includes(
        f.name,
      );
      const start = numeric
        ? '(?<![\\d.,+\\-])'
        : date
          ? '(?<![\\d/])'
          : '(?<![A-Za-z0-9._/-])';
      const end = numeric
        ? '(?![\\d.,+\\-])'
        : date
          ? '(?![\\d/])'
          : '(?![A-Za-z0-9._/-])';
      if (new RegExp(`${start}${escaped}${end}${suffix}`, 'i').test(other))
        f.confirmed = true;
    }
  }

  return { fields, checks };
}

export function fieldValue(
  bill: BillReading,
  name: BillFieldName,
): BillField | undefined {
  return bill.fields.find((f) => f.name === name);
}
