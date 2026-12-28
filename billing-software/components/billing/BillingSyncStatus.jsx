'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { billingQueueChanged, getQueuedBills, syncQueuedBills } from '@/lib/posOutbox';
export function BillingSyncStatus({ scope }) {
    const { organization_id, staff_id } = scope;
    const account = useMemo(() => ({ organization_id, staff_id }), [organization_id, staff_id]);
    const [bills, setBills] = useState([]);
    const [storageIssue, setStorageIssue] = useState(false);
    const refresh = useCallback(async () => {
        try {
            setBills(await getQueuedBills(account));
            setStorageIssue(false);
        }
        catch {
            setStorageIssue(true);
        }
    }, [account]);
    const sync = useCallback((retryIssues = false) => {
        void syncQueuedBills(account, retryIssues).catch(() => setStorageIssue(true));
    }, [account]);
    useEffect(() => {
        const onOnline = () => sync();
        const onVisible = () => { if (!document.hidden)
            sync(); };
        void refresh();
        sync();
        window.addEventListener('online', onOnline);
        window.addEventListener(billingQueueChanged, refresh);
        document.addEventListener('visibilitychange', onVisible);
        const timer = window.setInterval(onOnline, 5000);
        return () => {
            window.clearInterval(timer);
            window.removeEventListener('online', onOnline);
            window.removeEventListener(billingQueueChanged, refresh);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [refresh, sync]);
    if (storageIssue) {
        return <p role="alert" className="mb-4 rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900">
      This browser cannot open the local invoice queue.
    </p>;
    }
    if (!bills.length)
        return null;
    const blocked = bills.filter(bill => bill.issue);
    return (<div className="mb-4 rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900">
      <p role="status">{bills.length} {bills.length === 1 ? 'bill' : 'bills'} saved on this device, awaiting sync.</p>
      {blocked.length > 0 && (<details>
          <summary>{blocked.length} {blocked.length === 1 ? 'bill needs' : 'bills need'} attention</summary>
          <ul className="ml-4 list-disc">
            {blocked.map(bill => <li key={bill.request_id}>{bill.customer.customer_name} · {bill.issue}</li>)}
          </ul>
          <button type="button" className="mt-2 underline" onClick={() => sync(true)}>Retry bills</button>
        </details>)}
    </div>);
}
