export async function prepareTerminal() {
    if (!('serviceWorker' in navigator) || !('indexedDB' in window)) {
        throw new Error('Open the register in Edge or Chrome over HTTPS.');
    }
    await navigator.serviceWorker.register('/terminal-worker.js', { scope: '/terminal' });
    const registration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => window.setTimeout(() => reject(new Error('Offline assets are still downloading. Try again.')), 12000)),
    ]);
    const worker = registration.active;
    if (!worker)
        throw new Error('Offline mode could not start.');
    await new Promise((resolve, reject) => {
        const channel = new MessageChannel();
        const timeout = window.setTimeout(() => {
            channel.port1.close();
            reject(new Error('Offline assets could not be confirmed. Check your connection.'));
        }, 12000);
        channel.port1.onmessage = event => {
            clearTimeout(timeout);
            channel.port1.close();
            if (event.data)
                resolve();
            else
                reject(new Error('Offline assets could not be downloaded.'));
        };
        worker.postMessage('prepare-register', [channel.port2]);
    });
    await navigator.storage?.persist?.().catch(() => false);
}
