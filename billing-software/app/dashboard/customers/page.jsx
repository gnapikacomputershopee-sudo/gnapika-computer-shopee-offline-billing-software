// app/dashboard/customers/page.tsx
import { getCurrentUserContext } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { supabaseService } from '@/lib/supabase';
import { CustomerListView } from '@/components/customers/CustomerListView';
export const dynamic = 'force-dynamic';
const INITIAL_PAGE_SIZE = 25;
async function getCustomersData() {
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    const orgId = context.organization_id;
    const [customersRes, dueInvoicesRes] = await Promise.all([
        supabaseService
            .from('customers')
            .select(`
        *,
        invoices ( id, invoice_number, invoice_date, total_grand_amount, amount_paid, balance_due, payment_method ),
        service_jobs ( count )
      `, { count: 'exact' })
            .eq('organization_id', orgId)
            .order('created_at', { ascending: false })
            .range(0, INITIAL_PAGE_SIZE - 1),
        supabaseService
            .from('invoices')
            .select('customer_id, balance_due')
            .eq('organization_id', orgId)
            .gt('balance_due', 0),
    ]);
    if (customersRes.error) {
        console.error('Error fetching customers:', customersRes.error);
    }
    const totalCustomersCount = customersRes.count || 0;
    const dueRows = dueInvoicesRes.data || [];
    const dueCustomerIds = new Set(dueRows.map((r) => r.customer_id));
    const totalOutstandingCustomerDues = dueRows.reduce((sum, r) => sum + (parseFloat(r.balance_due) || 0), 0);
    return {
        customers: customersRes.data || [],
        totalCustomersCount,
        kpis: {
            totalCustomersCount,
            totalOutstandingCustomerDues,
            customersWithDuesCount: dueCustomerIds.size,
            clearedCustomersCount: Math.max(0, totalCustomersCount - dueCustomerIds.size),
        },
    };
}
export default async function CustomersPage() {
    const { customers, totalCustomersCount, kpis } = await getCustomersData();
    return (<div className="p-6 md:p-8">
      <CustomerListView initialCustomers={customers} initialTotal={totalCustomersCount} initialKpis={kpis}/>
    </div>);
}
