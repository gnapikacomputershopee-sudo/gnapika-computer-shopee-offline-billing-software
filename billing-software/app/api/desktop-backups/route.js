import { createHash, randomBytes } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { NextResponse } from 'next/server';
import { getCurrentUserContext } from '@/lib/auth';
import { supabaseService } from '@/lib/supabase';
import { z } from 'zod';
export const dynamic = 'force-dynamic';
async function owner() {
    const account = await getCurrentUserContext();
    return account?.isOwner ? account : null;
}
const reply = (data, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
export async function POST(request) {
    const context = await owner();
    if (!context)
        return reply({ error: 'Owner access is required.' }, 403);
    const parsed = z.object({ label: z.string().trim().min(1).max(80) }).safeParse(await request.json().catch(() => null));
    if (!parsed.success)
        return reply({ error: 'Enter a device name up to 80 characters.' }, 400);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key)
        return reply({ error: 'Cloud backup is unavailable.' }, 503);
    const token = randomBytes(32).toString('base64url');
    const { data, error } = await supabaseService.from('desktop_backup_devices').insert({
        organization_id: context.organization_id, label: parsed.data.label,
        token_hash: '\\x' + createHash('sha256').update(token).digest('hex'),
    }).select('id').single();
    if (error)
        return reply({ error: 'Could not pair this device.' }, 503);
    return reply({ pairing: JSON.stringify({ url, key, device: data.id, token }) }, 201);
}
export async function GET(request) {
    const context = await owner();
    if (!context)
        return reply({ error: 'Owner access is required.' }, 403);
    const device = z.string().uuid().safeParse(new URL(request.url).searchParams.get('device'));
    if (!device.success)
        return reply({ error: 'Select a desktop.' }, 400);
    const owned = await supabaseService.from('desktop_backup_devices').select('id')
        .eq('id', device.data).eq('organization_id', context.organization_id).maybeSingle();
    if (owned.error)
        return reply({ error: 'Could not look up this desktop.' }, 503);
    if (!owned.data)
        return reply({ error: 'Desktop not found.' }, 404);
    const { data, error } = await supabaseService.from('desktop_backup_snapshots').select('payload,version')
        .eq('device_id', device.data).order('version', { ascending: false }).limit(1).maybeSingle();
    if (error || !data)
        return reply({ error: 'No backup is available yet.' }, error ? 503 : 404);
    try {
        const bytes = gunzipSync(Buffer.from(data.payload, 'base64'), { maxOutputLength: 64 * 1024 * 1024 });
        if (bytes.subarray(0, 16).toString() !== 'SQLite format 3\0')
            throw new Error('Invalid SQLite snapshot');
        return new NextResponse(new Uint8Array(bytes), { headers: {
                'Cache-Control': 'no-store', 'Content-Type': 'application/octet-stream',
                'Content-Disposition': `attachment; filename="gnapika-backup-${data.version}.sqlite"`,
            } });
    }
    catch {
        return reply({ error: 'This snapshot could not be opened.' }, 422);
    }
}
export async function DELETE(request) {
    const context = await owner();
    if (!context)
        return reply({ error: 'Owner access is required.' }, 403);
    const parsed = z.object({ device: z.string().uuid() }).safeParse(await request.json().catch(() => null));
    if (!parsed.success)
        return reply({ error: 'Select a desktop.' }, 400);
    const { error } = await supabaseService.from('desktop_backup_devices')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', parsed.data.device).eq('organization_id', context.organization_id);
    return error ? reply({ error: 'Could not disable this desktop.' }, 503) : reply({ ok: true });
}
