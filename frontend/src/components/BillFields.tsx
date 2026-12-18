import type { MouseEvent } from 'react';
import { billLabel, billText, type BillField, type BillReading } from '../bill';

export function BillFields({
  bill,
  url,
  onOpen,
}: {
  bill: BillReading | undefined;
  url: string | undefined;
  onOpen: (event: MouseEvent<HTMLAnchorElement>, field: BillField) => void;
}) {
  if (!bill?.fields.length) return null;

  return (
    <section className="bill" aria-label="Bill fields">
      <p className="bill-heading">From the bill</p>
      <dl className="bill-fields">
        {bill.fields.map((field) => (
          <div
            className={
              field.confirmed ? 'bill-field' : 'bill-field unconfirmed'
            }
            key={field.name}
          >
            <dt>{billLabel(field.name)}</dt>
            <dd>
              {field.confirmed && url ? (
                <a
                  href={url}
                  target="_blank"
                  aria-label={`${billLabel(field.name)} ${billText(field)}`}
                  onClick={(event) => onOpen(event, field)}
                >
                  {billText(field)}
                </a>
              ) : (
                <span>{billText(field)}</span>
              )}
              {!field.confirmed && <span className="review">To review</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
