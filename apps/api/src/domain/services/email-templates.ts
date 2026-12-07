import { formatMoney, formatOrderNumber } from '@fena/shared';
import type { EmailMessage } from '../ports';
import type { OrderWithLines, RefundRec } from '../types';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function summaryRows(o: OrderWithLines): [string, string][] {
  const m = (v: number) => formatMoney(v, o.currency);
  const taxLabel = `${o.taxationType === 'GROSS' ? 'VAT included' : 'VAT'} (${o.taxRateBps / 100}%)`;
  return [
    ['Subtotal', m(o.subtotalMinor)],
    ...(o.discountMinor ? ([['Discount', `-${m(o.discountMinor)}`]] as [string, string][]) : []),
    [`Delivery (${o.deliveryMethodName})`, m(o.shippingMinor)],
    [taxLabel, m(o.taxMinor)],
    ['Total', m(o.totalMinor)],
  ];
}

/** Order confirmation: lines, discounts, delivery, tax and total, plus the delivery address. */
export function orderConfirmationEmail(o: OrderWithLines): EmailMessage {
  const number = formatOrderNumber(o.seq);
  const m = (v: number) => formatMoney(v, o.currency);
  const a = o.deliveryAddress;
  const address = [`${a.firstName} ${a.lastName}`, a.line1, a.line2, `${a.city} ${a.postcode}`, a.country].filter(Boolean) as string[];
  const lines = o.lines.map(
    (l) =>
      `${l.quantity} × ${l.name} @ ${m(l.unitPriceMinor)} = ${m(l.lineAmountMinor)}` +
      (l.discountMinor ? ` (discount -${m(l.discountMinor)})` : '') +
      (l.backorderQuantity ? ` [backorder: ${l.backorderQuantity}]` : ''),
  );
  const coupons = o.coupons.map((c) => `${c.code} (${c.discountPercentage}%): -${m(c.discountMinor)}`);
  const rows = summaryRows(o);
  const text = [
    `Thank you for your order ${number}.`,
    '',
    ...lines,
    ...(coupons.length ? ['', 'Coupons:', ...coupons] : []),
    '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    '',
    'Delivering to:',
    ...address,
  ].join('\n');
  const html =
    `<h1>Thank you for your order ${esc(number)}</h1>` +
    `<table cellpadding="4"><tr><th align="left">Item</th><th>Qty</th><th align="right">Price</th><th align="right">Amount</th><th align="right">Discount</th></tr>` +
    o.lines
      .map(
        (l) =>
          `<tr><td>${esc(l.name)}${l.backorderQuantity ? ` <em>(backorder: ${l.backorderQuantity})</em>` : ''}</td><td align="center">${l.quantity}</td>` +
          `<td align="right">${m(l.unitPriceMinor)}</td><td align="right">${m(l.lineAmountMinor)}</td><td align="right">${l.discountMinor ? `-${m(l.discountMinor)}` : ''}</td></tr>`,
      )
      .join('') +
    `</table>` +
    (coupons.length ? `<p>Coupons: ${coupons.map(esc).join(', ')}</p>` : '') +
    `<table cellpadding="4">${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td align="right"><strong>${esc(v)}</strong></td></tr>`).join('')}</table>` +
    `<p>Delivering to:<br>${address.map(esc).join('<br>')}</p>`;
  return { to: o.email, subject: `Order ${number} confirmed`, text, html };
}

export function refundConfirmationEmail(o: OrderWithLines, refund: RefundRec): EmailMessage {
  const number = formatOrderNumber(o.seq);
  const amount = formatMoney(o.totalMinor, o.currency);
  const text = `Your order ${number} has been refunded in full: ${amount}.\nReference: ${refund.providerRef ?? ''}`;
  const html = `<h1>Refund for order ${esc(number)}</h1><p>We have refunded <strong>${esc(amount)}</strong> in full.</p><p>Reference: ${esc(refund.providerRef ?? '')}</p>`;
  return { to: o.email, subject: `Order ${number} refunded`, text, html };
}
