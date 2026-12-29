import { NextResponse } from 'next/server';
import { getCurrentUserContext } from '@/lib/auth';
import { supabaseService } from '@/lib/supabase';
import { StorageError, authorizeFileDownload, deleteAuthorizedFile } from '@/lib/fileStorage';

export const dynamic = 'force-dynamic';

const reply = (data, status = 200) =>
    NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request, { params: routeParams }) {
    const context = await getCurrentUserContext();
    if (!context) return reply({ error: 'Unauthorized' }, 401);

    const { id } = await routeParams;
    const url = new URL(request.url);
    const inline = url.searchParams.get('inline') === '1';
    const shouldRedirect = url.searchParams.get('redirect') === '1';

    try {
        const result = await authorizeFileDownload({
            db: supabaseService,
            organizationId: context.organization_id,
            fileId: id,
            userContext: context,
            inline,
        });
        if (shouldRedirect) {
            return NextResponse.redirect(result.downloadUrl, {
                status: 307,
                headers: { 'Cache-Control': 'no-store' },
            });
        }
        return reply(result);
    } catch (err) {
        if (err instanceof StorageError) return reply({ error: err.message, code: err.code }, err.status);
        return reply({ error: 'Could not generate download link.' }, 500);
    }
}

export async function DELETE(_request, { params: routeParams }) {
    const context = await getCurrentUserContext();
    if (!context) return reply({ error: 'Unauthorized' }, 401);

    const { id } = await routeParams;
    try {
        const result = await deleteAuthorizedFile({
            db: supabaseService,
            organizationId: context.organization_id,
            fileId: id,
            userContext: context,
        });
        return reply(result);
    } catch (err) {
        if (err instanceof StorageError) return reply({ error: err.message, code: err.code }, err.status);
        return reply({ error: 'Could not delete file.' }, 500);
    }
}
