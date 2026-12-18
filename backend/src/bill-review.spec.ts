import { describe, expect, it } from 'bun:test';
import { buildBillReview, type BillReviewDocument } from './bill-review';
import type { BillCheck, BillField, BillFieldName, BillReading } from './bill';

const field = (
  name: BillFieldName,
  value: string,
  raw: string = value,
  page = 1,
  confirmed = true,
): BillField => ({ name, value, raw, page, confirmed });

const check = (
  name: BillCheck['name'],
  ok: boolean,
  calculated: string,
): BillCheck => ({ name, ok, calculated });

const document = (
  id: string,
  fields: BillField[],
  checks: BillCheck[] = [],
): BillReviewDocument => ({
  id,
  title: `${id}.pdf`,
  bill: { fields, checks } satisfies BillReading,
});

describe('buildBillReview', () => {
  it('puts a due date in To do with its page and printed value', () => {
    const doc = document('a', [field('due', '2026-09-30', '30/09/2026', 1)]);

    const report = buildBillReview([doc], new Date(2026, 8, 25));

    expect(report.todo).toEqual([
      {
        id: 'due-a',
        text: 'This bill is due in 5 days, on 30/09/2026.',
        evidence: [
          { documentId: 'a', title: 'a.pdf', page: 1, quote: '30/09/2026' },
        ],
      },
    ]);
  });

  it('compares a bill with the previous one of the same supplier', () => {
    const old = document('old', [
      field('supplier', 'NOBE'),
      field('issued', '2026-01-30'),
      field('total', '3900', '39,00'),
      field('consumption', '50', '50,000'),
    ]);
    const current = document('current', [
      field('supplier', 'NOBE'),
      field('issued', '2026-02-27'),
      field('total', '4100', '41,00'),
      field('consumption', '55', '55,000'),
    ]);

    const report = buildBillReview(
      [current, old],
      new Date('2026-03-01T00:00:00Z'),
    );

    expect(
      report.changed.find((item) => item.id === 'changed-total-current'),
    ).toMatchObject({
      text: 'The total went from €39.00 to €41.00 (+5.1%).',
      evidence: [
        { documentId: 'old', page: 1, quote: '39,00' },
        { documentId: 'current', page: 1, quote: '41,00' },
      ],
    });
    expect(
      report.changed.find((item) => item.id === 'changed-consumption-current')
        ?.text,
    ).toBe('Consumption went from 50.000 kWh to 55.000 kWh (+10.0%).');
  });

  it('reports a price rise between two bills of the same supplier', () => {
    const old = document('old', [
      field('supplier', 'NOBE'),
      field('issued', '2026-01-30'),
      field('energyPriceP1', '0.1'),
    ]);
    const current = document('current', [
      field('supplier', 'NOBE'),
      field('issued', '2026-02-27'),
      field('energyPriceP1', '0.11'),
    ]);

    const report = buildBillReview(
      [current, old],
      new Date('2026-03-01T00:00:00Z'),
    );

    expect(
      report.changed.find(
        (item) => item.id === 'changed-price-energyPriceP1-current',
      ),
    ).toMatchObject({
      text: 'The P1 energy price rose from 0.1 to 0.11 €/kWh (+10.0%).',
      evidence: [
        { documentId: 'old', page: 1, quote: '0.1' },
        { documentId: 'current', page: 1, quote: '0.11' },
      ],
    });
  });

  it('reports a total that does not add up, with the values', () => {
    const doc = document(
      'bad-total',
      [
        field('subtotal', '10000', '100,00', 2),
        field('tax', '2100', '21,00', 1),
        field('total', '12200', '122,00', 1),
      ],
      [check('total', false, '12100')],
    );

    const report = buildBillReview([doc]);

    expect(report.doesNotAddUp[0]).toMatchObject({
      id: 'check-bad-total-total',
      text: 'Subtotal plus VAT is €121.00, but the invoice total says €122.00.',
    });
    expect(report.doesNotAddUp[0].evidence).toHaveLength(3);
  });

  it('reports a VAT amount that does not match its rate, with the values', () => {
    const doc = document(
      'bad-vat',
      [
        field('subtotal', '10000', '100,00'),
        field('taxRate', '21'),
        field('tax', '2200', '22,00'),
      ],
      [check('tax', false, '2100')],
    );

    expect(buildBillReview([doc]).doesNotAddUp[0].text).toBe(
      'At 21% the VAT on €100.00 is €21.00, but the invoice says €22.00.',
    );
  });

  it('reports detail lines that do not add up to the subtotal', () => {
    const doc = document(
      'bad-detail',
      [field('subtotal', '1448', '14,48', 2)],
      [check('detail', false, '1449')],
    );

    expect(buildBillReview([doc]).doesNotAddUp[0].text).toBe(
      'The detail lines do not add up to the subtotal of €14.48.',
    );
  });

  it('reports energy lines that do not add up to the stated consumption', () => {
    const doc = document(
      'bad-kwh',
      [field('consumption', '200', '200,000')],
      [check('consumption', false, '100000')],
    );

    expect(buildBillReview([doc]).doesNotAddUp[0].text).toBe(
      'The energy lines do not add up to the stated consumption of 200.000 kWh.',
    );
  });

  it('reports one invoice number on more than one document', () => {
    const first = document('first', [
      field('supplier', 'NOBE'),
      field('issued', '2026-01-30'),
      field('invoice', '260000001'),
    ]);
    const second = document('second', [
      field('supplier', 'NOBE'),
      field('issued', '2026-02-27'),
      field('invoice', '260000001'),
    ]);

    const report = buildBillReview([first, second]);

    expect(report.doesNotAddUp).toHaveLength(1);
    expect(report.doesNotAddUp[0]).toMatchObject({
      id: 'duplicate-NOBE-2026-260000001',
      text: 'Invoice number 260000001 from NOBE appears more than once in 2026.',
    });
    expect(report.doesNotAddUp[0].evidence.map((e) => e.documentId)).toEqual([
      'first',
      'second',
    ]);
  });

  it('does not call the same invoice number a duplicate across suppliers or years', () => {
    const first = document('first', [
      field('supplier', 'NOBE'),
      field('issued', '2025-01-30'),
      field('invoice', '260000001'),
    ]);
    const second = document('second', [
      field('supplier', 'DIGI'),
      field('issued', '2026-02-27'),
      field('invoice', '260000001'),
    ]);
    const third = document('third', [
      field('supplier', 'NOBE'),
      field('issued', '2026-02-27'),
      field('invoice', '260000001'),
    ]);

    expect(buildBillReview([first, second, third]).doesNotAddUp).toEqual([]);
  });

  it('does not build a finding from an old check with no calculated value', () => {
    const doc = document(
      'old',
      [
        field('subtotal', '10000', '100,00'),
        field('tax', '2100', '21,00'),
        field('total', '12200', '122,00'),
      ],
      [{ name: 'total', ok: false }],
    );

    expect(buildBillReview([doc]).doesNotAddUp).toEqual([]);
  });

  it('does not rest a finding on an unconfirmed value', () => {
    const doc = document(
      'bad',
      [
        field('subtotal', '10000', '100,00', 1, false),
        field('tax', '2100', '21,00'),
        field('total', '12200', '122,00'),
      ],
      [check('total', false, '12100')],
    );

    expect(buildBillReview([doc]).doesNotAddUp).toEqual([]);
  });

  it('says nothing about a bill with no checks, no due date and no previous bill', () => {
    const doc = document('plain', [field('supplier', 'NOBE')]);

    expect(buildBillReview([doc])).toEqual({
      todo: [],
      changed: [],
      doesNotAddUp: [],
    });
  });
});
