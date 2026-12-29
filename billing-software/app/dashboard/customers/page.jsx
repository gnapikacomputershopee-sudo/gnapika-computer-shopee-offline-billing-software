// app/dashboard/customers/page.tsx
import { getCurrentUserContext } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { supabaseService } from '@/lib/supabase';
import { getDesktopBillsByCustomer } from '@/lib/billingRegister';
import { CustomerListView } from '@/components/customers/CustomerListView';
export const dynamic = 'force-dynamic';
const INITIAL_PAGE_SIZE = 25;

async function getCustomersData() {
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    const orgId = context.organization_id;
    const [customersRes, allCustomersRes, dueInvoicesRes] = await Promise.all([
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
            .from('customers')
            .select('id, customer_name, phone_number, alt_phone_number, email')
            .eq('organization_id', orgId)
            .limit(1000),
        supabaseService
            .from('invoices')
            .select('customer_id, balance_due')
            .eq('organization_id', orgId)
            .gt('balance_due', 0),
    ]);
    if (customersRes.error) {
        console.error('Error fetching customers:', customersRes.error);
    }
    const allCustomers = allCustomersRes.data || [];
    const desktopByCustomer = await getDesktopBillsByCustomer(orgId, allCustomers);

    const customers = (customersRes.data || []).map((c) => {
        const desktopBills = desktopByCustomer.get(c.id) || [];
        if (!desktopBills.length) return c;
        const merged = [...(c.invoices || []), ...desktopBills].sort(
            (a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || '')),
        );
        return { ...c, invoices: merged };
    });

    const totalCustomersCount = customersRes.count || 0;
    const dueCustomerIds = new Set();
    let totalOutstandingCustomerDues = 0;

    for (const r of dueInvoicesRes.data || []) {
        const due = parseFloat(r.balance_due) || 0;
        if (due > 0) {
            if (r.customer_id) dueCustomerIds.add(r.customer_id);
            totalOutstandingCustomerDues += due;
        }
    }
    for (const [customerId, bills] of desktopByCustomer) {
        for (const bill of bills) {
            if (bill.balance_due > 0) {
                dueCustomerIds.add(customerId);
                totalOutstandingCustomerDues += bill.balance_due;
            }
        }
    }
    totalOutstandingCustomerDues = Math.round(totalOutstandingCustomerDues * 100) / 100;

    return {
        customers,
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
