import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { supabaseService } from '@/lib/supabase';
import { extractAccessories, cleanProblemDescription } from '@/lib/serviceHelpers';
import { ServicesListView } from '@/components/services/ServicesListView';
export const dynamic = 'force-dynamic';
const INITIAL_PAGE_SIZE = 25;
async function getServicesData() {
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    if (!context.isOwner && !hasPermission(context.permissions, 'services')) {
        if (hasPermission(context.permissions, 'billing')) {
            redirect('/dashboard/billing');
        }
        redirect('/dashboard');
    }
    const { data: services, count, error } = await supabaseService
        .from('service_jobs')
        .select(`
      id,
      service_ref_number,
      created_at,
      device_type,
      company_brand,
      model,
      problem_description,
      accessories,
      status,
      estimated_cost,
      customers ( customer_name, phone_number ),
      user_profiles!service_jobs_assigned_technician_id_fkey ( full_name )
    `, { count: 'exact' })
        .eq('organization_id', context.organization_id)
        .order('created_at', { ascending: false })
        .range(0, INITIAL_PAGE_SIZE - 1);
    if (error) {
        console.error('Error fetching services:', error);
        return { services: [], total: 0 };
    }
    const formatted = (services || []).map((svc) => ({
        ...svc,
        accessoriesList: extractAccessories(svc),
        clean_problem_description: cleanProblemDescription(svc.problem_description),
    }));
    return { services: formatted, total: count || 0 };
}
export default async function ServicesPage() {
    const { services, total } = await getServicesData();
    return (<div className="p-6 md:p-8">
      <ServicesListView initialServices={services} initialTotal={total}/>
    </div>);
}
