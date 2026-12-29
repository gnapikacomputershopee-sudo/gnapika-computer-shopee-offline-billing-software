'use client';
import { useCallback, useEffect, useState } from 'react';
import { Download, Paperclip, Trash2, Upload } from 'lucide-react';

function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function computeFileSha256Hex(file) {
    const buffer = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function FileAttachments({ category, entityType, entityId, title = 'Attachments', accept = '.pdf,image/jpeg,image/png,image/webp' }) {
    const [files, setFiles] = useState([]);
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [r2Configured, setR2Configured] = useState(true);
    const [migrationPending, setMigrationPending] = useState(false);
    const [message, setMessage] = useState('');

    const loadFiles = useCallback(async () => {
        if (!entityId) return;
        setLoading(true);
        try {
            const res = await fetch(`/api/files?entityType=${encodeURIComponent(entityType)}&entityId=${encodeURIComponent(entityId)}`);
            if (!res.ok) {
                setMessage('Could not load attachments.');
                return;
            }
            const data = await res.json();
            setFiles(data.files || []);
            setR2Configured(Boolean(data.r2Configured));
            setMigrationPending(Boolean(data.migrationPending));
        } catch {
            setMessage('Offline — attachments will load when reconnected.');
        } finally {
            setLoading(false);
        }
    }, [entityId, entityType]);

    useEffect(() => {
        loadFiles();
    }, [loadFiles]);

    async function handleUpload(event) {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setUploading(true);
        setMessage('');
        try {
            const sha256 = await computeFileSha256Hex(file);
            const idempotencyKey = `${category}:${entityId}:${sha256}`;
            const mimeType = file.type || 'application/octet-stream';

            const initRes = await fetch('/api/files', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    category,
                    entityType,
                    entityId,
                    filename: file.name,
                    mimeType,
                    sizeBytes: file.size,
                    sha256,
                    idempotencyKey,
                }),
            });
            const initData = await initRes.json();
            if (!initRes.ok) throw new Error(initData.error || 'Could not start upload.');

            if (!initData.duplicate) {
                const putRes = await fetch(initData.uploadUrl, {
                    method: initData.method || 'PUT',
                    headers: initData.headers || { 'Content-Type': mimeType },
                    body: file,
                });
                if (!putRes.ok) throw new Error('Direct upload to Cloudflare R2 failed.');

                const doneRes = await fetch(`/api/files/${encodeURIComponent(initData.file.id)}/complete`, {
                    method: 'POST',
                });
                const doneData = await doneRes.json();
                if (!doneRes.ok) throw new Error(doneData.error || 'Could not verify uploaded file.');
                setMessage('File uploaded and verified.');
            } else {
                setMessage('This exact file is already attached.');
            }
            await loadFiles();
        } catch (err) {
            setMessage(err instanceof Error ? err.message : 'Upload failed.');
        } finally {
            setUploading(false);
        }
    }

    async function handleDownload(fileId, inline = false) {
        setMessage('');
        try {
            const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/download${inline ? '?inline=1' : ''}`);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Download link unavailable.');
            window.open(data.downloadUrl, '_blank', 'noopener,noreferrer');
        } catch (err) {
            setMessage(err instanceof Error ? err.message : 'Could not open file.');
        }
    }

    async function handleDelete(fileId) {
        setMessage('');
        try {
            const res = await fetch(`/api/files/${encodeURIComponent(fileId)}/download`, { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Could not remove file.');
            setMessage('File removed.');
            await loadFiles();
        } catch (err) {
            setMessage(err instanceof Error ? err.message : 'Could not remove file.');
        }
    }

    return (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-3 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <Paperclip className="w-4 h-4 text-primary" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                        {title} ({files.length})
                    </h3>
                </div>
                <label className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition ${
                    (!r2Configured || migrationPending || uploading)
                        ? 'opacity-50 cursor-not-allowed border-slate-200 text-slate-400'
                        : 'cursor-pointer border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                }`}>
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploading ? 'Uploading...' : 'Upload file'}</span>
                    <input
                        type="file"
                        accept={accept}
                        disabled={!r2Configured || migrationPending || uploading}
                        onChange={handleUpload}
                        className="sr-only"
                    />
                </label>
            </div>

            {migrationPending && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                    Waiting for Supabase migration <code>022_r2_file_storage.sql</code> to be applied.
                </p>
            )}
            {!migrationPending && !r2Configured && (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                    Cloudflare R2 credentials are not configured yet. Set <code>CLOUDFLARE_R2_*</code> variables on the server to enable uploads.
                </p>
            )}
            {message && <p role="status" className="text-xs text-slate-600 dark:text-slate-300">{message}</p>}

            {loading ? (
                <p className="text-xs text-slate-400">Loading files...</p>
            ) : files.length === 0 ? (
                <p className="text-xs text-slate-500">No files attached yet.</p>
            ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                    {files.map((item) => (
                        <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
                            <div className="min-w-0">
                                <div className="font-semibold text-slate-900 dark:text-white truncate">{item.filename}</div>
                                <div className="text-[11px] text-slate-500">
                                    {formatBytes(item.sizeBytes)} · {new Date(item.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => handleDownload(item.id, false)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>Download</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleDelete(item.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 cursor-pointer"
                                    aria-label={`Remove ${item.filename}`}
                                >
                                    <Trash2 className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
