import { formatMoney, type OrderStatus, type PaymentStatus } from '@fena/shared';
import type { ReactNode } from 'react';

export const money = formatMoney;

const STATUS_COLOURS: Record<string, string> = {
  pending_payment: 'bg-amber-100 text-amber-800',
  awaiting_payment: 'bg-amber-100 text-amber-800',
  failed: 'bg-red-100 text-red-800',
  confirmed: 'bg-emerald-100 text-emerald-800',
  paid: 'bg-emerald-100 text-emerald-800',
  refund_pending: 'bg-sky-100 text-sky-800',
  refunded: 'bg-slate-200 text-slate-800',
  expired: 'bg-slate-200 text-slate-600',
  cancelled: 'bg-slate-200 text-slate-600',
  sent: 'bg-emerald-100 text-emerald-800',
  pending: 'bg-amber-100 text-amber-800',
  succeeded: 'bg-emerald-100 text-emerald-800',
  voided: 'bg-slate-200 text-slate-600',
};

export function Badge({ value }: { value: OrderStatus | PaymentStatus | string }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_COLOURS[value] ?? 'bg-slate-100 text-slate-700'}`}>
      {value.replace(/_/g, ' ')}
    </span>
  );
}

export function ErrorBox({ error }: { error: string | null | undefined }) {
  if (!error) return null;
  return <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>;
}

export function Notice({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">{children}</div>;
}

export function PageTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-semibold">{children}</h1>
      {right}
    </div>
  );
}

export const fmtDate = (iso: string) => new Date(iso).toLocaleString();

export function TotalsTable({
  currency,
  rows,
}: {
  currency: string;
  rows: { label: string; minor: number | null | undefined; negative?: boolean; strong?: boolean }[];
}) {
  return (
    <dl className="space-y-1 text-sm">
      {rows.map((r) => (
        <div key={r.label} className={`flex justify-between ${r.strong ? 'border-t border-slate-200 pt-2 text-base font-semibold' : ''}`}>
          <dt>{r.label}</dt>
          <dd>{r.negative && r.minor ? `-${money(r.minor, currency)}` : money(r.minor, currency)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function taxLabel(taxationType: 'NET' | 'GROSS', rateBps: number) {
  return `${taxationType === 'GROSS' ? 'VAT included' : 'VAT'} (${rateBps / 100}%)`;
}
