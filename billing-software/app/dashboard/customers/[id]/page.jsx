// app/dashboard/customers/[id]/page.tsx
import { getCurrentUserContext } from '@/lib/auth';
import { redirect, notFound } from 'next/navigation';
import { supabaseService } from '@/lib/supabase';
import { getAmcContracts, getCustomerDevices, getCrmActivities } from '@/lib/crm';
import { getDesktopBillsByCustomer } from '@/lib/billingRegister';
import { CustomerDetailView } from '@/components/customers/CustomerDetailView';
export const dynamic = 'force-dynamic';
export default async function CustomerDetailPage({ params: routeParams }) {
    const params = await routeParams;
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    const customerId = params.id;
    // 1. Fetch customer details
    const { data: customer, error: customerError } = await supabaseService
        .from('customers')
        .select('*')
        .eq('id', customerId)
        .eq('organization_id', context.organization_id)
        .single();
    if (customerError || !customer) {
        notFound();
    }
    // 2. Fetch customer invoices, service jobs, org customers (for unambiguous desktop matching), and CRM data
    const [invoicesRes, servicesRes, orgCustomersRes, amcs, devices, activities] = await Promise.all([
        supabaseService
            .from('invoices')
            .select(`
      *,
      customers ( id, customer_name, phone_number, alt_phone_number, email, address, gstin ),
      invoice_items (
        id,
        quantity,
        unit_price_snapshot,
        discount_applied,
        gst_rate_snapshot,
        taxable_amount,
        line_total,
        products ( name, sku, description, catalog_details )
      )
    `)
            .eq('customer_id', customerId)
            .eq('organization_id', context.organization_id)
            .order('invoice_date', { ascending: false }),
        supabaseService
            .from('service_jobs')
            .select(`
      id,
      service_ref_number,
      created_at,
      device_type,
      company_brand,
      model,
      problem_description,
      diagnosis,
      estimated_cost,
      status,
      expected_completion_date
    `)
            .eq('customer_id', customerId)
            .eq('organization_id', context.organization_id)
            .order('created_at', { ascending: false }),
        supabaseService
            .from('customers')
            .select('id, customer_name, phone_number, alt_phone_number, email')
            .eq('organization_id', context.organization_id)
            .limit(1000),
        getAmcContracts(context.organization_id, customerId),
        getCustomerDevices(context.organization_id, customerId),
        getCrmActivities(context.organization_id, customerId),
    ]);

    const desktopByCustomer = await getDesktopBillsByCustomer(
        context.organization_id,
        orgCustomersRes.data || [customer],
    );
    const desktopBills = desktopByCustomer.get(customerId) || [];
    const combinedInvoices = [...(invoicesRes.data || []), ...desktopBills].sort(
        (a, b) => String(b.invoice_date || '').localeCompare(String(a.invoice_date || '')),
    );

    return (<div className="max-w-6xl mx-auto">
      <CustomerDetailView customer={customer} invoices={combinedInvoices} services={servicesRes.data || []} amcs={amcs || []} devices={devices || []} activities={activities || []}/>
    </div>);
}
