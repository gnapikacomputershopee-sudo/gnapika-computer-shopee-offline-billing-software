'use client';
import { useRef,useState } from 'react';
import { useRouter } from 'next/navigation';

export function StockAdjustment({ product,branch,branches,onClose,onSave }) {
    const router=useRouter();
    const requestId=useRef();
    const saving=useRef(false);
    const [status,setStatus]=useState('');
    const [busy,setBusy]=useState(false);
    async function submit(event) {
        event.preventDefault();
        if (saving.current) return;
        saving.current=true;
        setBusy(true);
        const values=Object.fromEntries(new FormData(event.currentTarget));
        requestId.current ||= crypto.randomUUID();
        try {
            const response=await fetch('/api/products/stock',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({...values,request_id:requestId.current,product_id:product.id,branch_id:values.branch_id || null}),
                signal:AbortSignal.timeout(8000),
            });
            const data=await response.json();
            if (!response.ok) throw Error(data.error || 'Could not save the adjustment.');
            onSave();
            router.refresh();
        } catch(error) {
            setStatus(error.message);
        } finally {
            saving.current=false;
            setBusy(false);
        }
    }
    return <form onSubmit={submit} className="space-y-3 rounded-lg border bg-background p-4 text-sm">
        <h2 className="font-semibold">Adjust stock · {product.name}</h2>
        {branches.length>0 && <label className="block">Branch <select name="branch_id" defaultValue={branch || branches[0].id}
            className="ml-2 rounded border bg-background px-2 py-1">{branches.map(row=><option key={row.id} value={row.id}>{row.name}</option>)}</select></label>}
        <label className="block">Change in units <input name="quantity_to_add" type="number" required step=".001"
            className="ml-2 rounded border bg-background px-2 py-1" placeholder="e.g. −2 or 5"/></label>
        <div className="flex gap-3"><button disabled={busy} className="rounded bg-emerald-800 px-3 py-2 text-white">Save adjustment</button>
          <button type="button" disabled={busy} onClick={onClose}>Cancel</button></div>
        {status && <p role="alert">{status}</p>}
    </form>;
}
