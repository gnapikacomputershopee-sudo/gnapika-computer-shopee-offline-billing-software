'use client';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';

export function DashboardRefresh() {
    const path = usePathname();
    const router = useRouter();
    useEffect(() => {
        let revision;
        let lastRefresh = Date.now();
        let pending = false;
        const pendingRequest = new AbortController();
        async function check() {
            if (document.hidden || !navigator.onLine || pending) return;
            pending = true;
            try {
                const response = await fetch('/api/shop-revision', {
                    cache: 'no-store',
                    signal: AbortSignal.any([pendingRequest.signal, AbortSignal.timeout(5000)]),
                });
                if (response.status === 401 || pendingRequest.signal.aborted) return;
                if (!response.ok) throw new Error('Revision unavailable');
                const { revision: next } = await response.json();
                if (!Number.isSafeInteger(next)) throw new Error('Invalid revision');
                if (revision !== next) {
                    revision = next;
                    lastRefresh = Date.now();
                    router.refresh();
                }
            } catch {
                if (!pendingRequest.signal.aborted && Date.now() - lastRefresh >= 30_000) {
                    lastRefresh = Date.now();
                    router.refresh();
                }
            } finally {
                pending = false;
            }
        }
        const timer = window.setInterval(check, 6000);
        window.addEventListener('online', check);
        document.addEventListener('visibilitychange', check);
        void check();
        return () => {
            pendingRequest.abort();
            window.clearInterval(timer);
            window.removeEventListener('online', check);
            document.removeEventListener('visibilitychange', check);
        };
    }, [path, router]);
    return null;
}
