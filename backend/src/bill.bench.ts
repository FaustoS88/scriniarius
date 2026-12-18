// Prints the confirmation bench for the bill fields: one correct pair of texts, then each
// field changed in one of the two readers while the known answer stays the same.
import { fieldValue, readBill, type BillFieldName } from './bill';

export const pages = [
  `NOBE SOLUCIONES Y ENERGIA, S.L.U.
DATOS DE LA FACTURA DE ELECTRICIDAD
IMPORTE FACTURA: 121,00 €
Nº Factura: 260000001
Fecha emisión factura: 25/09/2026
Periodo de consumo: Del 26/08/2026 al 21/09/2026
Fecha de cargo/fecha límite de pago: 30/09/2026
Consumo total: 100,000 kWh`,
  `DETALLE DE LA FACTURA
Cargo de prueba: P1 100,000 kWh 0,450000 €/kWh 45,00 €
Otro cargo: P2 100,000 kWh 0,450000 €/kWh 45,00 €
Término de Energía Activa: P1 60,000 kWh 0,100000 €/kWh 6,00 €
Término de Energía Activa: P2 40,000 kWh 0,100000 €/kWh 4,00 €
Término de Energía Activa: P3 0,000 kWh 0,150000 €/kWh 0,00 €
Base imponible 100,00 €
IVA (21%) 21,00 €`,
];

export const truth: Record<BillFieldName, string> = {
  invoice: '260000001',
  issued: '2026-09-25',
  due: '2026-09-30',
  periodStart: '2026-08-26',
  periodEnd: '2026-09-21',
  subtotal: '10000',
  tax: '2100',
  taxRate: '21',
  total: '12100',
  consumption: '100',
  supplier: 'NOBE',
  energyPriceP1: '0.1',
  energyPriceP2: '0.1',
  energyPriceP3: '0.15',
};

const mutations: [BillFieldName, string, string][] = [
  ['invoice', 'Nº Factura: 260000001', 'Nº Factura: 260000002'],
  [
    'issued',
    'Fecha emisión factura: 25/09/2026',
    'Fecha emisión factura: 25/09/2027',
  ],
  [
    'due',
    'fecha límite de pago: 30/09/2026',
    'fecha límite de pago: 30/09/2027',
  ],
  ['periodStart', 'Del 26/08/2026', 'Del 28/08/2026'],
  ['periodEnd', 'al 21/09/2026', 'al 23/09/2026'],
  ['subtotal', 'Base imponible 100,00 €', 'Base imponible 110,00 €'],
  ['tax', 'IVA (21%) 21,00 €', 'IVA (21%) 23,00 €'],
  ['taxRate', 'IVA (21%)', 'IVA (25%)'],
  ['total', 'IMPORTE FACTURA: 121,00 €', 'IMPORTE FACTURA: 122,00 €'],
  ['consumption', 'Consumo total: 100,000 kWh', 'Consumo total: 200,000 kWh'],
  ['supplier', 'NOBE SOLUCIONES Y ENERGIA', 'DIGI Spain Telecom'],
  [
    'energyPriceP1',
    'Término de Energía Activa: P1 60,000 kWh 0,100000 €/kWh',
    'Término de Energía Activa: P1 60,000 kWh 0,110000 €/kWh',
  ],
  [
    'energyPriceP2',
    'Término de Energía Activa: P2 40,000 kWh 0,100000 €/kWh',
    'Término de Energía Activa: P2 40,000 kWh 0,110000 €/kWh',
  ],
  [
    'energyPriceP3',
    'Término de Energía Activa: P3 0,000 kWh 0,150000 €/kWh',
    'Término de Energía Activa: P3 0,000 kWh 0,160000 €/kWh',
  ],
];

function count() {
  return { fields: 0, confirmed: 0, flagged: 0, wrong: 0 };
}

const good = count();
const correct = readBill(pages, pages.join('\n'))!;
for (const f of correct.fields) {
  good.fields++;
  if (f.confirmed) good.confirmed++;
  else good.flagged++;
  if (f.confirmed && f.value !== truth[f.name]) good.wrong++;
}

const mutated = count();
for (const [field, from, to] of mutations) {
  const broken = pages.map((page) => page.replace(from, to));
  const reading = readBill(broken, pages.join('\n'))!;
  mutated.fields += reading.fields.length;
  for (const f of reading.fields) {
    if (f.confirmed) mutated.confirmed++;
    else mutated.flagged++;
    if (f.confirmed && f.value !== truth[f.name]) mutated.wrong++;
  }
  if (fieldValue(reading, field)?.confirmed) {
    console.error('a changed value stayed confirmed:', field);
    process.exitCode = 1;
  }
}

const otherMutated = count();
for (const [, from, to] of mutations) {
  const reading = readBill(pages, pages.join('\n').replace(from, to))!;
  otherMutated.fields += reading.fields.length;
  for (const f of reading.fields) {
    if (f.confirmed) otherMutated.confirmed++;
    else otherMutated.flagged++;
    if (f.confirmed && f.value !== truth[f.name]) otherMutated.wrong++;
  }
}

const row = (name: string, n: typeof good) =>
  `| ${name} | ${n.fields} | ${n.confirmed} | ${n.flagged} | ${n.wrong} |`;
console.log(
  '| Case | Fields | Confirmed | Flagged for review | Confirmed but wrong |',
);
console.log('|---|---:|---:|---:|---:|');
console.log(row('both texts agree', good));
console.log(row('one reader changes one value', mutated));
console.log(row('the other reader changes one value', otherMutated));
