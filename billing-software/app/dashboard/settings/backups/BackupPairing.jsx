'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
export function BackupPairing({ device }) {
    const [pairing, setPairing] = useState('');
    const [status, setStatus] = useState('');
    const [busy, setBusy] = useState(false);
    const router = useRouter();
    async function submit(event) {
        event.preventDefault();
        setBusy(true);
        setStatus('');
        try {
            const label = new FormData(event.currentTarget).get('name');
            const response = await fetch('/api/desktop-backups', {
                method: device ? 'DELETE' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(device ? { device } : { label }),
            });
            const data = await response.json();
            if (!response.ok)
                throw new Error(data.error);
            if (data.pairing)
                setPairing(data.pairing);
            router.refresh();
        }
        catch (error) {
            setStatus(error instanceof Error ? error.message : 'Could not update backup settings.');
        }
        finally {
            setBusy(false);
        }
    }
    return <form className={device ? 'inline' : 'grid gap-3'} onSubmit={submit}>
    {!device && <label>Device name<input required name="name" maxLength={80} className="ml-2 rounded border px-2 py-1"/></label>}
    <button disabled={busy} type="submit" className="w-fit rounded bg-emerald-800 px-3 py-2 text-white">
      {device ? 'Disable uploads' : 'Create pairing code'}
    </button>
    {pairing && <div className="grid gap-2">
      <label>Pairing code<textarea readOnly value={pairing} className="block w-full rounded border px-2 py-1"/></label>
      <button type="button" className="w-fit underline" onClick={async () => {
                try {
                    await navigator.clipboard.writeText(pairing);
                    setStatus('Pairing code copied.');
                }
                catch {
                    setStatus('Select and copy the code.');
                }
            }}>Copy pairing code</button>
    </div>}
    {status && <p role="status">{status}</p>}
  </form>;
}
