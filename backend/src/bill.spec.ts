import { describe, expect, it } from 'bun:test';
import { fieldValue, readBill } from './bill';

const electricity = [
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

const phone = [
  `FACTURA Número: DGFC2600000001
Periodo de consumo 15/08/2026 - 14/09/2026
Fecha de emisión 23/09/2026
Fecha de vencimiento 29/09/2026
Total a pagar (Impuestos incluidos): 12, 10€
IMPORTE (base imponible) 10,00 €
IMPUESTOS (21.00% IVA) 2,10 €`,
  `DESGLOSE DE SERVICIOS POR LÍNEA
Total sin impuestos 10,00 €
Total 12,10 €`,
];

describe('readBill', () => {
  it('reads the values and their pages from a bill with the span layout', () => {
    const bill = readBill(electricity)!;

    expect(fieldValue(bill, 'invoice')).toMatchObject({
      value: '260000001',
      raw: '260000001',
      page: 1,
      confirmed: false,
    });
    expect(fieldValue(bill, 'issued')?.value).toBe('2026-09-25');
    expect(fieldValue(bill, 'due')?.value).toBe('2026-09-30');
    expect(fieldValue(bill, 'periodStart')?.value).toBe('2026-08-26');
    expect(fieldValue(bill, 'periodEnd')?.value).toBe('2026-09-21');
    expect(fieldValue(bill, 'subtotal')?.value).toBe('10000');
    expect(fieldValue(bill, 'subtotal')?.page).toBe(2);
    expect(fieldValue(bill, 'tax')?.value).toBe('2100');
    expect(fieldValue(bill, 'taxRate')?.value).toBe('21');
    expect(fieldValue(bill, 'total')?.value).toBe('12100');
    expect(fieldValue(bill, 'consumption')?.value).toBe('100');
    expect(fieldValue(bill, 'supplier')).toMatchObject({
      value: 'NOBE',
      page: 1,
    });
    expect(fieldValue(bill, 'energyPriceP1')).toMatchObject({
      value: '0.1',
      page: 2,
    });
    expect(fieldValue(bill, 'energyPriceP3')?.value).toBe('0.15');
    expect(fieldValue(bill, 'total')?.confirmed).toBe(true);
    expect(fieldValue(bill, 'subtotal')?.confirmed).toBe(true);
    expect(fieldValue(bill, 'tax')?.confirmed).toBe(true);
    expect(bill.checks).toEqual([
      { name: 'total', ok: true, calculated: '12100' },
      { name: 'tax', ok: true, calculated: '2100' },
      { name: 'detail', ok: true, calculated: '10000' },
      { name: 'consumption', ok: true, calculated: '100000' },
    ]);
  });

  it('reads a phone bill whose amount has a space after the comma', () => {
    const bill = readBill(phone)!;

    expect(fieldValue(bill, 'invoice')?.value).toBe('DGFC2600000001');
    expect(fieldValue(bill, 'total')).toMatchObject({
      value: '1210',
      raw: '12, 10',
    });
    expect(fieldValue(bill, 'tax')?.value).toBe('210');
    expect(bill.checks).toEqual([
      { name: 'total', ok: true, calculated: '1210' },
      { name: 'tax', ok: true, calculated: '210' },
      { name: 'detail', ok: true, calculated: '1000' },
    ]);
  });

  it('confirms the fields once a second text has the same values', () => {
    const bill = readBill(electricity, electricity.join('\n'))!;

    expect(bill.fields.every((field) => field.confirmed)).toBe(true);
  });

  it('confirms the fields when the second text has non-breaking spaces', () => {
    const second = electricity.join('\n').replace(/ /g, '\u00a0');
    const bill = readBill(electricity, second)!;

    expect(bill.fields.every((field) => field.confirmed)).toBe(true);
  });

  it('does not confirm a date that only one text has', () => {
    const bill = readBill(
      electricity,
      electricity.join('\n').replace('25/09/2026', '25/09/2027'),
    )!;

    expect(fieldValue(bill, 'issued')?.confirmed).toBe(false);
    expect(fieldValue(bill, 'due')?.confirmed).toBe(true);
  });

  it('does not confirm a date with the value of another field in the second text', () => {
    const sameDates = electricity.map((page) =>
      page.replace('25/09/2026', '30/09/2026'),
    );
    const bill = readBill(sameDates, electricity.join('\n'))!;

    expect(fieldValue(bill, 'issued')).toMatchObject({
      value: '2026-09-30',
      confirmed: false,
    });
    expect(fieldValue(bill, 'due')?.confirmed).toBe(true);
  });

  it.each([
    ['issued', '25/09/2026'],
    ['due', '30/09/2026'],
    ['periodEnd', '21/09/2026'],
  ])(
    'does not confirm %s when the other text has an extra digit after the date',
    (name, date) => {
      const bill = readBill(
        electricity,
        electricity.join('\n').replaceAll(date, `${date}0`),
      )!;

      expect(fieldValue(bill, name)?.confirmed).toBe(false);
    },
  );

  it('does not confirm a rate that only matches a number elsewhere in the other text', () => {
    const bill = readBill(
      electricity.map((page) => page.replace('IVA (21%)', 'IVA (25%)')),
      electricity.join('\n'),
    )!;

    expect(fieldValue(bill, 'taxRate')).toMatchObject({
      value: '25',
      confirmed: false,
    });
    expect(bill.checks.find((check) => check.name === 'tax')).toEqual({
      name: 'tax',
      ok: false,
      calculated: '2500',
    });
  });

  it('does not confirm an amount that is only the tail of a larger number in the other text', () => {
    const broken = electricity.map((page) =>
      page.replace('IVA (21%) 21,00 €', 'IVA (21%) 22,00 €'),
    );
    const other = electricity
      .join('\n')
      .replace('121,00 €', '122,00 €')
      .replace('IVA (21%) 21,00 €', 'IVA (21%) 20,00 €');
    const bill = readBill(broken, other)!;

    expect(fieldValue(bill, 'tax')).toMatchObject({
      value: '2200',
      confirmed: false,
    });
  });

  it('does not confirm a rate from a percentage without the word for VAT', () => {
    const bill = readBill(
      electricity.map((page) => page.replace('IVA (21%)', 'IVA (25%)')),
      'descuento 25%',
    )!;

    expect(fieldValue(bill, 'taxRate')).toMatchObject({
      value: '25',
      confirmed: false,
    });
  });

  it('does not confirm an amount that follows a thousands separator in the other text', () => {
    const broken = electricity.map((page) =>
      page.replace('Base imponible 100,00 €', 'Base imponible 100,01 €'),
    );
    const bill = readBill(broken, 'Total factura: 1.121,00 €')!;

    expect(fieldValue(bill, 'total')).toMatchObject({
      value: '12100',
      confirmed: false,
    });
  });

  it('does not confirm an invoice number that is inside a longer alphanumeric token', () => {
    const broken = electricity.map((page) =>
      page.replace('Nº Factura: 260000001', 'Nº Factura: ABC123'),
    );
    const bill = readBill(broken, 'Factura: XABC123')!;

    expect(fieldValue(bill, 'invoice')).toMatchObject({
      value: 'ABC123',
      confirmed: false,
    });
  });

  it('does not confirm an amount after a minus sign in the other text', () => {
    const broken = electricity.map((page) =>
      page.replace('Base imponible 100,00 €', 'Base imponible 100,01 €'),
    );
    const bill = readBill(broken, 'Total factura: -121,00 €')!;

    expect(fieldValue(bill, 'total')).toMatchObject({
      value: '12100',
      confirmed: false,
    });
  });

  it('does not confirm an invoice number that is a prefix of a longer hyphenated one', () => {
    const broken = electricity.map((page) =>
      page.replace('Nº Factura: 260000001', 'Nº Factura: ABC-123'),
    );
    const bill = readBill(broken, 'Factura: ABC-123-4')!;

    expect(fieldValue(bill, 'invoice')).toMatchObject({
      value: 'ABC-123',
      confirmed: false,
    });
  });

  it('keeps the punctuation of an invoice number', () => {
    const slash = electricity.map((page) =>
      page.replace('Nº Factura: 260000001', 'Nº Factura: 2026/123'),
    );
    const dot = electricity.map((page) =>
      page.replace('Nº Factura: 260000001', 'Nº Factura: ABC.123'),
    );

    expect(fieldValue(readBill(slash)!, 'invoice')?.value).toBe('2026/123');
    expect(fieldValue(readBill(dot)!, 'invoice')?.value).toBe('ABC.123');
  });

  it('does not confirm a total that does not add up', () => {
    const broken = electricity.map((page) =>
      page.replace('121,00 €', '122,00 €'),
    );
    const bill = readBill(broken)!;

    expect(fieldValue(bill, 'total')?.confirmed).toBe(false);
    expect(bill.checks.find((check) => check.name === 'total')).toEqual({
      name: 'total',
      ok: false,
      calculated: '12100',
    });
    expect(fieldValue(bill, 'subtotal')?.confirmed).toBe(true);
  });

  it('records a detail sum that does not add up', () => {
    const bill = readBill(
      electricity.map((page) => page.replace('45,00 €', '46,00 €')),
    )!;

    expect(bill.checks.find((check) => check.name === 'detail')).toEqual({
      name: 'detail',
      ok: false,
      calculated: '10100',
    });
  });

  it('records a consumption that does not match its energy lines', () => {
    const bill = readBill(
      electricity.map((page) =>
        page.replace(
          'Consumo total: 100,000 kWh',
          'Consumo total: 200,000 kWh',
        ),
      ),
    )!;

    expect(bill.checks.find((check) => check.name === 'consumption')).toEqual({
      name: 'consumption',
      ok: false,
      calculated: '100000',
    });
    expect(fieldValue(bill, 'consumption')?.confirmed).toBe(false);
  });

  it('does not keep a consumption it cannot read as a number', () => {
    const bill = readBill(
      electricity.map((page) =>
        page.replace('Consumo total: 100,000 kWh', 'Consumo total: , kWh'),
      ),
    )!;

    expect(fieldValue(bill, 'consumption')).toBeUndefined();
  });

  it('leaves a missing total as no bill at all', () => {
    expect(
      readBill(['Nº Factura: 123', 'Base imponible 10,00 €']),
    ).toBeUndefined();
  });
});
