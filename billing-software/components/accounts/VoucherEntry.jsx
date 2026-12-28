'use client';
import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { accounts, voucherKinds } from '@/lib/accounts';
const field = 'mt-1 block w-full rounded border border-slate-400 bg-white px-2 py-2 font-normal text-slate-900';
export function VoucherEntry({ date, existing }) {
    const router = useRouter();
    const id = useRef();
    const lock = useRef(false);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    async function save(event) {
        event.preventDefault();
        if (lock.current)
            return;
        lock.current = true;
        setBusy(true);
        setStatus('');
        const form = event.currentTarget;
        id.current ||= crypto.randomUUID();
        try {
            const response = await fetch('/api/accounts/vouchers', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...Object.fromEntries(new FormData(form)), id: existing?.id || id.current, request_id:id.current, edit_version:existing?.edit_version || 0 }),
                signal: AbortSignal.timeout(8000),
            });
            const data = await response.json();
            if (!response.ok)
                throw new Error(data.error || 'Could not save the voucher.');
            id.current = undefined;
            if (!existing) form.reset();
            setStatus('Voucher saved.');
            router.refresh();
        }
        catch (error) {
            setStatus(error instanceof Error ? error.message : 'Could not save the voucher.');
        }
        finally {
            lock.current = false;
            setBusy(false);
        }
    }
    return <details className="rounded-lg border border-slate-300 bg-white p-4 text-slate-900">
    <summary className="cursor-pointer font-bold">{existing ? 'Edit '+existing.memo : 'New voucher'}</summary>
    <form onSubmit={save} className="mt-4 grid gap-3 text-sm font-semibold sm:grid-cols-2 lg:grid-cols-3">
      <label>Date<input type="date" name="voucher_date" defaultValue={existing?.voucher_date || date} required className={field}/></label>
      <label>Voucher type<select name="kind" defaultValue={existing?.kind} className={field}>{voucherKinds.map(kind => <option key={kind}>{kind}</option>)}</select></label>
      <label>Amount (₹)<input type="number" name="amount" defaultValue={existing?.amount} min=".01" step=".01" required className={field}/></label>
      <label>Debit<select name="debit_account" defaultValue={existing?.debit_account || ""} required className={field}><option value="">Select account</option>{Object.entries(accounts).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
      <label>Credit<select name="credit_account" defaultValue={existing?.credit_account || ""} required className={field}><option value="">Select account</option>{Object.entries(accounts).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
      <label>Narration<input name="memo" defaultValue={existing?.memo} maxLength={255} required className={field}/></label>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-3">
        <button type="submit" disabled={busy} className="rounded bg-emerald-800 px-4 py-2 text-white disabled:opacity-60">{busy ? 'Saving…' : existing ? 'Save changes' : 'Post voucher'}</button>
        <p role="status" className="font-normal">{status}</p>
      </div>
    </form>
  </details>;
}
