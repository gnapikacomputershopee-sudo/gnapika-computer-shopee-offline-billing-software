// app/dashboard/quotations/page.tsx
import { getCurrentUserContext } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { getQuotations, computeCompanyQuotationSummary } from '@/lib/quotations';
import { QuotationsDashboardView } from '@/components/quotations/QuotationsDashboardView';
export default async function QuotationsPage() {
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    // Single fetch + 0ms synchronous summary computation (no double-fetch!)
    const quotations = await getQuotations(context.organization_id);
    const companySummary = computeCompanyQuotationSummary(quotations);
    return (<div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
      <QuotationsDashboardView quotations={quotations} isOwner={context.isOwner} companySummary={companySummary}/>
    </div>);
}
