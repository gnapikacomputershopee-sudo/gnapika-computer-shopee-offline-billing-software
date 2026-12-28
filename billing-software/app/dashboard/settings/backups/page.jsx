import { redirect } from 'next/navigation';
import { getCurrentUserContext } from '@/lib/auth';
import { supabaseService } from '@/lib/supabase';
import { BackupPairing } from './BackupPairing';
export default async function DesktopBackupsPage() {
    const account = await getCurrentUserContext();
    if (!account?.isOwner)
        redirect('/dashboard');
    const { data, error } = await supabaseService.from('desktop_backup_devices').select('id,label,last_backup_at,revoked_at')
        .eq('organization_id', account.organization_id).order('created_at', { ascending: false });
    return <div className="mx-auto max-w-3xl space-y-4 rounded bg-white p-5 text-slate-900">
    <h1 className="text-xl font-bold">Desktop backups</h1>
    <p>Pair each offline register once. Paste the generated code into <strong>Cloud backup</strong> on that desktop.</p>
    <BackupPairing />
    {error && <p role="alert">Backup storage is temporarily unavailable.</p>}
    <ul className="grid gap-3">{(data || []).map(device => <li key={device.id} className="grid gap-2 rounded border p-3">
      <strong>{device.label}</strong>
      <span>{device.last_backup_at ? 'Latest backup ' + new Date(device.last_backup_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : 'Waiting for the first backup'}</span>
      <div className="flex flex-wrap items-center gap-3">
        {device.last_backup_at && <a className="underline" href={'/api/desktop-backups?device=' + device.id}>Download database</a>}
        {!device.revoked_at ? <BackupPairing device={device.id}/> : <span>Uploads disabled</span>}
      </div>
    </li>)}</ul>
  </div>;
}
