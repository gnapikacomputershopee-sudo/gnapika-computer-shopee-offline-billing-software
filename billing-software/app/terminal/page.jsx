import { TerminalWorkspace } from '@/components/billing/TerminalWorkspace';
export const dynamic = 'force-static';
export const metadata = {
    title: 'Gnapika Desk · Billing terminal',
    manifest: '/terminal.webmanifest',
    applicationName: 'Gnapika Desk',
    appleWebApp: { capable: true, title: 'Gnapika Desk' },
};
export default function TerminalPage() {
    return <TerminalWorkspace />;
}
