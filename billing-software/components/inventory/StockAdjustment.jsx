'use client';
import { useRef,useState } from 'react';
import { useRouter } from 'next/navigation';

export function StockAdjustment({ product,branch,branches,onClose,onSave }) {
    const router=useRouter();
    const requestId=useRef();
    const saving=useRef(false);
    const [status,setStatus]=useState('');
    const [busy,setBusy]=useState(false);
    const [quantity,setQuantity]=useState('');
    const [manualQuantity,setManualQuantity]=useState('');
    const [serialText,setSerialText]=useState('');
    const parsedSerials=serialText.split(/[\r\n,]+/).map(v=>v.trim()).filter(Boolean);
    const handleSerialChange=(next)=>{
        setSerialText(next);
        const count=next.split(/[\r\n,]+/).map(v=>v.trim()).filter(Boolean).length;
        if (count>0) {
            const sign=Number(manualQuantity)<0 ? -1 : 1;
            setQuantity(String(sign*count));
        } else {
            setQuantity(manualQuantity);
        }
    };
    const handleQuantityChange=(next)=>{
        if (parsedSerials.length===0) {
            setManualQuantity(next);
            setQuantity(next);
        }
    };
    async function submit(event) {
        event.preventDefault();
        if (saving.current) return;
        saving.current=true;
        setBusy(true);
        setStatus('');
        const values=Object.fromEntries(new FormData(event.currentTarget));
        requestId.current ||= crypto.randomUUID();
        try {
            const response=await fetch('/api/products/stock',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({
                    ...values,
                    quantity_to_add:quantity,
                    serial_numbers:parsedSerials,
                    request_id:requestId.current,
                    product_id:product.id,
                    branch_id:values.branch_id || null,
                }),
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
            value={quantity} readOnly={parsedSerials.length>0} onChange={e=>handleQuantityChange(e.target.value)}
            className="ml-2 rounded border bg-background px-2 py-1 read-only:opacity-70" placeholder="e.g. −2 or 5"/></label>
        <label className="block space-y-1">
            <span>Serial numbers <span className="text-xs text-slate-500">(optional, one per line{parsedSerials.length ? ` · ${parsedSerials.length} entered → ${Number(quantity) >= 0 ? '+' : ''}${quantity} units` : ''})</span></span>
            <textarea
                value={serialText}
                onChange={e=>handleSerialChange(e.target.value)}
                rows={3}
                placeholder="Optional: scan or type one serial/barcode per line (units update automatically; repeated barcodes allowed)"
                className="block w-full rounded border bg-background px-2.5 py-1.5 font-mono text-xs"
            />
        </label>
        <div className="flex gap-3"><button disabled={busy} className="rounded bg-emerald-800 px-3 py-2 text-white">Save adjustment</button>
          <button type="button" disabled={busy} onClick={onClose}>Cancel</button></div>
        {status && <p role="alert">{status}</p>}
    </form>;
}

