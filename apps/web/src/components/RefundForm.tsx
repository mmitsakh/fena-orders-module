import { REFUND_REASONS, type RefundReason } from '@fena/shared';
import { useState } from 'react';

const LABELS: Record<RefundReason, string> = {
  customer_return: 'Returned by customer (restock)',
  not_shipped: 'Not shipped (restock)',
  faulty_item: 'Faulty item (write off)',
  other: 'Other (decide restock after inspection)',
};

export function RefundForm({ onSubmit, busy }: { onSubmit: (reason: RefundReason, note: string) => void; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<RefundReason>('customer_return');
  const [note, setNote] = useState('');
  if (!open)
    return (
      <button className="btn-danger" onClick={() => setOpen(true)}>
        Request full refund
      </button>
    );
  return (
    <div className="card w-full space-y-2 sm:w-96">
      <label className="label" htmlFor="refund-reason">
        Reason
      </label>
      <select id="refund-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value as RefundReason)}>
        {REFUND_REASONS.map((r) => (
          <option key={r} value={r}>
            {LABELS[r]}
          </option>
        ))}
      </select>
      <input className="input" placeholder="Note (optional)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex gap-2">
        <button className="btn-danger" disabled={busy} onClick={() => onSubmit(reason, note)}>
          Refund in full
        </button>
        <button className="btn-secondary" onClick={() => setOpen(false)}>
          Back
        </button>
      </div>
    </div>
  );
}
