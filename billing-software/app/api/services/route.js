import { NextResponse } from 'next/server';
import { supabaseService } from '@/lib/supabase';
import { getCurrentUserContext } from '@/lib/auth';
import { generateNextServiceRefNumber } from '@/lib/sequence';
import { extractAccessories, cleanProblemDescription } from '@/lib/serviceHelpers';
import { syncCustomer } from '@/lib/customerSync';
import { invalidateCache } from '@/lib/serverCache';
export const dynamic = 'force-dynamic';
export async function GET(request) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        const { searchParams } = new URL(request.url);
        const paginated = searchParams.get('paginated') === '1';
        const q = (searchParams.get('q') || '').trim();
        const status = searchParams.get('status') || 'ALL';
        const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10) || 1);
        const limit = Math.min(100, Math.max(5, parseInt(searchParams.get('limit') || '25', 10) || 25));
        const from = (page - 1) * limit;
        const to = from + limit - 1;
        const orgId = context.organization_id;
        if (paginated) {
            let matchingCustomerIds = [];
            if (q) {
                const { data: matchedCustomers } = await supabaseService
                    .from('customers')
                    .select('id')
                    .eq('organization_id', orgId)
                    .or(`customer_name.ilike.%${q}%,phone_number.ilike.%${q}%`)
                    .limit(100);
                matchingCustomerIds = (matchedCustomers || []).map((c) => c.id);
            }
            let dbQuery = supabaseService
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
                .eq('organization_id', orgId);
            if (status && status !== 'ALL') {
                if (status === 'ACTIVE') {
                    dbQuery = dbQuery.not('status', 'in', '("Completed","Delivered","Cancelled")');
                }
                else {
                    dbQuery = dbQuery.eq('status', status);
                }
            }
            if (q) {
                const baseOr = `service_ref_number.ilike.%${q}%,company_brand.ilike.%${q}%,model.ilike.%${q}%,device_type.ilike.%${q}%,problem_description.ilike.%${q}%`;
                if (matchingCustomerIds.length > 0) {
                    dbQuery = dbQuery.or(`${baseOr},customer_id.in.(${matchingCustomerIds.join(',')})`);
                }
                else {
                    dbQuery = dbQuery.or(baseOr);
                }
            }
            const { data: services, count, error } = await dbQuery
                .order('created_at', { ascending: false })
                .range(from, to);
            if (error)
                throw error;
            const formatted = (services || []).map((svc) => ({
                ...svc,
                accessoriesList: extractAccessories(svc),
                clean_problem_description: cleanProblemDescription(svc.problem_description),
            }));
            const total = count || 0;
            return NextResponse.json({
                data: formatted,
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit)),
            });
        }
        const { data: services, error } = await supabaseService
            .from('service_jobs')
            .select(`
        *,
        customers ( customer_name, phone_number, address ),
        user_profiles!service_jobs_assigned_technician_id_fkey ( full_name ),
        service_job_parts ( id, quantity_consumed, products ( name, sku ) )
      `)
            .eq('organization_id', orgId)
            .order('created_at', { ascending: false })
            .limit(50);
        if (error)
            throw error;
        const formattedServices = (services || []).map((svc) => ({
            ...svc,
            accessories: extractAccessories(svc),
            clean_problem_description: cleanProblemDescription(svc.problem_description),
        }));
        return NextResponse.json(formattedServices);
    }
    catch (error) {
        return NextResponse.json({ error: error?.message || 'Internal Server Error' }, { status: 500 });
    }
}
export async function POST(request) {
    try {
        const context = await getCurrentUserContext();
        if (!context)
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        const body = await request.json();
        const { customer, customer_id, branch_id, device_type, company_brand, model, serial_number, problem_description, service_type, estimated_cost, assigned_technician_id, expected_completion_date, accessories, } = body;
        // 1. Resolve or Create Customer with two-way synchronization
        let resolvedCustomerId = customer_id || customer?.id;
        let syncedCustomer = null;
        if (customer?.customer_name) {
            syncedCustomer = await syncCustomer(context.organization_id, customer);
            resolvedCustomerId = syncedCustomer?.id;
        }
        else if (resolvedCustomerId) {
            const { data: existing } = await supabaseService
                .from('customers')
                .select('*')
                .eq('organization_id', context.organization_id)
                .eq('id', resolvedCustomerId)
                .maybeSingle();
            syncedCustomer = existing;
        }
        if (!resolvedCustomerId) {
            return NextResponse.json({ error: "Customer name or customer selection is required." }, { status: 400 });
        }
        // 2. Resolve default branch
        let activeBranchId = branch_id;
        if (!activeBranchId) {
            const { data: defaultBranch } = await supabaseService
                .from('branches')
                .select('id')
                .eq('organization_id', context.organization_id)
                .limit(1)
                .maybeSingle();
            activeBranchId = defaultBranch?.id;
        }
        if (!activeBranchId) {
            const { data: newBranch } = await supabaseService
                .from('branches')
                .insert([{
                    organization_id: context.organization_id,
                    name: 'Main Branch',
                }])
                .select()
                .single();
            activeBranchId = newBranch?.id;
        }
        // Generate sequential service reference number (Format: GCS-SER<FY>/<Sequence>, e.g. GCS-SER26-27/1)
        const serviceRefNumber = await generateNextServiceRefNumber(context.organization_id);
        // Process accessories list
        const accessoriesList = Array.isArray(accessories)
            ? accessories.map((a) => String(a).trim()).filter(Boolean)
            : (typeof accessories === 'string' && accessories.trim()
                ? accessories.split(',').map((a) => a.trim()).filter(Boolean)
                : []);
        const accessoriesText = accessoriesList.join(', ');
        const baseJobData = {
            organization_id: context.organization_id,
            customer_id: resolvedCustomerId,
            branch_id: activeBranchId,
            service_ref_number: serviceRefNumber,
            device_type: device_type || 'Laptop',
            company_brand: company_brand || 'General',
            model: model || 'Standard',
            serial_number: serial_number || null,
            problem_description: problem_description || 'Diagnostic & Service',
            diagnosis: service_type || null,
            estimated_cost: parseFloat(estimated_cost) || 0,
            assigned_technician_id: assigned_technician_id || null,
            expected_completion_date: expected_completion_date || null,
            status: 'Received',
        };
        let newService = null;
        // Try inserting with native accessories column first
        const { data: insertedWithAcc, error: accError } = await supabaseService
            .from('service_jobs')
            .insert([{
                ...baseJobData,
                accessories: accessoriesText || null,
            }])
            .select(`
        *,
        customers ( customer_name, phone_number, alt_phone_number, address, email )
      `)
            .single();
        if (!accError && insertedWithAcc) {
            newService = insertedWithAcc;
        }
        else if (accError?.code === '42703' || accError?.message?.includes('accessories')) {
            // Column 'accessories' does not exist in schema yet - fallback to embedding tag in problem_description
            const fallbackProblem = accessoriesText
                ? `${baseJobData.problem_description}\n\n[Accessories: ${accessoriesText}]`
                : baseJobData.problem_description;
            const { data: fallbackService, error: fallbackError } = await supabaseService
                .from('service_jobs')
                .insert([{
                    ...baseJobData,
                    problem_description: fallbackProblem,
                }])
                .select(`
          *,
          customers ( customer_name, phone_number, alt_phone_number, address, email )
        `)
                .single();
            if (fallbackError)
                throw fallbackError;
            newService = fallbackService;
        }
        else if (accError) {
            throw accError;
        }
        // Always attach parsed accessories array & clean description to response
        newService.accessories = accessoriesList;
        newService.clean_problem_description = problem_description || 'Diagnostic & Service';
        if (syncedCustomer) {
            newService.customers = syncedCustomer;
        }
        // Initial status history entry
        await supabaseService
            .from('service_status_history')
            .insert([{
                service_job_id: newService.id,
                status_changed_to: 'Received',
                changed_at: new Date().toISOString(),
                notes: accessoriesText ? `Service job registered. Accessories received: ${accessoriesText}` : 'Service job registered',
            }]);
        invalidateCache(`dashboard:${context.organization_id}`, `reports:${context.organization_id}`);
        return NextResponse.json(newService, { status: 201 });
    }
    catch (error) {
        console.error("Service registration error:", error);
        return NextResponse.json({ error: error?.message || "Internal Server Error" }, { status: 500 });
    }
}
