import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { billingRegister, billingRegisterTotals } from '@/lib/billingRegister';
import { BillingDashboardView } from '@/components/billing/BillingDashboardView';
export const dynamic = 'force-dynamic';
const INITIAL_PAGE_SIZE = 25;
async function getBillingData() {
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    if (!context.isOwner && !hasPermission(context.permissions, 'billing')) {
        if (hasPermission(context.permissions, 'services')) {
            redirect('/dashboard/services');
        }
        redirect('/dashboard');
    }
    const orgId = context.organization_id;
    const [register, totals] = await Promise.all([
        billingRegister(orgId, { limit: INITIAL_PAGE_SIZE }),
        billingRegisterTotals(orgId),
    ]);
    return {
        invoices: register.data,
        totalCount: register.total,
        kpis: {
            totalInvoicesCount: totals.invoiceCount,
            totalSalesAmount: totals.totalSales,
            totalCollectedAmount: totals.totalPaid,
            totalOutstandingDue: totals.totalDue,
            dueInvoicesCount: totals.dueCount,
            paidInvoicesCount: totals.invoiceCount-totals.dueCount,
        },
    };
}
export default async function BillingPage() {
    const { invoices, totalCount, kpis } = await getBillingData();
    return (<div className="p-6 md:p-8">
      <div className="mb-4 flex justify-end">
        <Link className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted" href="/dashboard/billing/desktop">Desktop bills and payments</Link>
      </div>
      <BillingDashboardView initialInvoices={invoices} initialTotal={totalCount} initialKpis={kpis}/>
    </div>);
}
