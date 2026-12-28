// lib/crm.ts
import { supabaseService } from './supabase';
import { cachedFetch, invalidateCache } from './serverCache';
// ==========================================
// 1. LEADS & INQUIRY PIPELINE
// ==========================================
export async function getCrmLeads(organizationId, filter) {
    const allLeads = await cachedFetch(`crm:leads:${organizationId}`, 45_000, async () => {
        const [tableRes, auditRes] = await Promise.all([
            supabaseService
                .from('crm_leads')
                .select(`
            *,
            user_profiles!crm_leads_assigned_staff_id_fkey ( full_name )
          `)
                .eq('organization_id', organizationId)
                .order('created_at', { ascending: false }),
            supabaseService
                .from('audit_logs')
                .select('id, details, timestamp, entity_id')
                .eq('organization_id', organizationId)
                .eq('action', 'CRM_LEAD_SAVE')
                .order('timestamp', { ascending: false })
                .limit(200),
        ]);
        const map = new Map();
        if (!tableRes.error && tableRes.data) {
            for (const d of tableRes.data) {
                map.set(d.id, {
                    ...d,
                    estimated_value: parseFloat(d.estimated_value || '0') || 0,
                    assigned_staff_name: d.user_profiles?.full_name,
                });
            }
        }
        if (!auditRes.error && auditRes.data) {
            for (const l of auditRes.data) {
                const lead = l.details;
                const leadKey = lead?.id || l.entity_id;
                if (leadKey && !map.has(leadKey)) {
                    map.set(leadKey, {
                        ...lead,
                        id: leadKey,
                        estimated_value: parseFloat(lead.estimated_value || '0') || 0,
                        created_at: lead.created_at || l.timestamp,
                    });
                }
            }
        }
        return Array.from(map.values()).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    });
    if (filter?.status) {
        return allLeads.filter((l) => l.status === filter.status);
    }
    return allLeads;
}
export async function createCrmLead(lead) {
    const newId = crypto.randomUUID();
    const payload = {
        ...lead,
        id: newId,
        estimated_value: Math.max(0, lead.estimated_value || 0),
        status: lead.status || 'New Lead',
        source: lead.source || 'Walk-in',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
    };
    let tableSuccess = false;
    try {
        const { data, error } = await supabaseService
            .from('crm_leads')
            .insert([payload])
            .select()
            .single();
        if (!error && data) {
            tableSuccess = true;
        }
    }
    catch (err) {
        console.warn('Direct insert into crm_leads failed, using audit fallback:', err);
    }
    // Guaranteed persistent storage in audit_logs
    try {
        const { error: insErr } = await supabaseService.from('audit_logs').insert([
            {
                organization_id: lead.organization_id,
                action: 'CRM_LEAD_SAVE',
                entity_type: 'CRM_LEAD',
                entity_id: newId,
                details: payload,
            },
        ]);
        if (insErr) {
            console.error('Audit fallback insert error for crm_lead:', insErr);
        }
    }
    catch (err) {
        console.warn('Audit fallback notice for crm_lead:', err);
    }
    invalidateCache(`crm:leads:${lead.organization_id}`);
    return payload;
}
export async function updateLeadStatus(leadId, organizationId, status, extra) {
    let tableSuccess = false;
    try {
        const updateData = {
            status,
            updated_at: new Date().toISOString(),
        };
        if (extra?.lost_reason)
            updateData.lost_reason = extra.lost_reason;
        if (extra?.notes)
            updateData.notes = extra.notes;
        const { error } = await supabaseService
            .from('crm_leads')
            .update(updateData)
            .eq('id', leadId)
            .eq('organization_id', organizationId);
        if (!error)
            tableSuccess = true;
    }
    catch (err) {
        console.warn('Error updating lead status in crm_leads:', err);
    }
    // Fallback audit log: fetch existing lead details, update status, and write new snapshot
    try {
        const { data: logs } = await supabaseService
            .from('audit_logs')
            .select('details')
            .eq('organization_id', organizationId)
            .eq('action', 'CRM_LEAD_SAVE')
            .eq('entity_id', leadId)
            .order('timestamp', { ascending: false })
            .limit(1);
        const existing = logs?.[0]?.details || { id: leadId, organization_id: organizationId };
        const updatedLead = {
            ...existing,
            status,
            lost_reason: extra?.lost_reason || existing.lost_reason,
            notes: extra?.notes ? `${existing.notes ? existing.notes + '\n' : ''}${extra.notes}` : existing.notes,
            updated_at: new Date().toISOString(),
        };
        await supabaseService.from('audit_logs').insert([
            {
                organization_id: organizationId,
                action: 'CRM_LEAD_SAVE',
                entity_type: 'CRM_LEAD',
                entity_id: leadId,
                details: updatedLead,
            },
        ]);
        invalidateCache(`crm:leads:${organizationId}`);
        return true;
    }
    catch (err) {
        console.error('Audit fallback update error for crm_lead:', err);
        invalidateCache(`crm:leads:${organizationId}`);
        return tableSuccess;
    }
}
// ==========================================
// 2. CUSTOMER INTERACTIONS & FOLLOW-UPS
// ==========================================
export async function getCrmActivities(organizationId, customerId) {
    const allActivities = await cachedFetch(`crm:activities:${organizationId}`, 45_000, async () => {
        const [tableRes, auditRes] = await Promise.all([
            supabaseService
                .from('crm_activities')
                .select(`
            *,
            customers ( customer_name, phone_number ),
            user_profiles!crm_activities_created_by_user_id_fkey ( full_name )
          `)
                .eq('organization_id', organizationId)
                .order('created_at', { ascending: false })
                .limit(200),
            supabaseService
                .from('audit_logs')
                .select('id, details, timestamp, entity_id')
                .eq('organization_id', organizationId)
                .eq('action', 'CRM_ACTIVITY_SAVE')
                .order('timestamp', { ascending: false })
                .limit(200),
        ]);
        const map = new Map();
        if (!tableRes.error && tableRes.data) {
            for (const d of tableRes.data) {
                map.set(d.id, {
                    ...d,
                    customer_name: d.customers?.customer_name,
                    customer_phone: d.customers?.phone_number,
                    created_by_name: d.user_profiles?.full_name,
                });
            }
        }
        if (!auditRes.error && auditRes.data) {
            for (const l of auditRes.data) {
                const act = l.details;
                const actKey = act?.id || l.entity_id;
                if (actKey && !map.has(actKey)) {
                    map.set(actKey, {
                        ...act,
                        id: actKey,
                        created_at: act.created_at || l.timestamp,
                    });
                }
            }
        }
        return Array.from(map.values()).sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
    });
    if (customerId) {
        return allActivities.filter((a) => a.customer_id === customerId);
    }
    return allActivities;
}
export async function logCrmActivity(activity) {
    const newId = crypto.randomUUID();
    const payload = {
        ...activity,
        id: newId,
        created_at: new Date().toISOString(),
    };
    let tableSuccess = false;
    try {
        const { data, error } = await supabaseService
            .from('crm_activities')
            .insert([payload])
            .select()
            .single();
        if (!error && data)
            tableSuccess = true;
    }
    catch (err) {
        console.warn('Direct insert into crm_activities failed, using audit fallback:', err);
    }
    try {
        const { error: insErr } = await supabaseService.from('audit_logs').insert([
            {
                organization_id: activity.organization_id,
                action: 'CRM_ACTIVITY_SAVE',
                entity_type: 'CRM_ACTIVITY',
                entity_id: newId,
                details: payload,
            },
        ]);
        if (insErr) {
            console.error('Audit fallback insert error for activity:', insErr);
        }
    }
    catch (err) {
        console.warn('Audit fallback notice for activity:', err);
    }
    invalidateCache(`crm:activities:${activity.organization_id}`);
    return payload;
}
export async function getUpcomingFollowUps(organizationId) {
    const todayStr = new Date().toISOString().slice(0, 10);
    const allActivities = await getCrmActivities(organizationId);
    return allActivities
        .filter((a) => a.follow_up_status === 'Pending' && a.follow_up_date && a.follow_up_date >= todayStr)
        .sort((a, b) => (a.follow_up_date || '').localeCompare(b.follow_up_date || ''));
}
export async function updateFollowUpStatus(activityId, organizationId, status) {
    let tableSuccess = false;
    try {
        const { error } = await supabaseService
            .from('crm_activities')
            .update({ follow_up_status: status })
            .eq('id', activityId)
            .eq('organization_id', organizationId);
        if (!error)
            tableSuccess = true;
    }
    catch (err) {
        console.warn('Error updating follow_up_status:', err);
    }
    try {
        const { data: logs } = await supabaseService
            .from('audit_logs')
            .select('details')
            .eq('organization_id', organizationId)
            .eq('action', 'CRM_ACTIVITY_SAVE')
            .eq('entity_id', activityId)
            .order('timestamp', { ascending: false })
            .limit(1);
        const existing = logs?.[0]?.details || { id: activityId, organization_id: organizationId };
        const updated = {
            ...existing,
            follow_up_status: status,
        };
        await supabaseService.from('audit_logs').insert([
            {
                organization_id: organizationId,
                action: 'CRM_ACTIVITY_SAVE',
                entity_type: 'CRM_ACTIVITY',
                entity_id: activityId,
                details: updated,
            },
        ]);
        invalidateCache(`crm:activities:${organizationId}`);
        return true;
    }
    catch (err) {
        console.error('Audit fallback error updating follow-up status:', err);
        invalidateCache(`crm:activities:${organizationId}`);
        return tableSuccess;
    }
}
// ==========================================
// 3. ANNUAL MAINTENANCE CONTRACTS (AMC)
// ==========================================
export async function getAmcContracts(organizationId, customerId) {
    const allContracts = await cachedFetch(`crm:amc:${organizationId}`, 45_000, async () => {
        const todayMs = new Date().getTime();
        const [tableRes, auditRes] = await Promise.all([
            supabaseService
                .from('amc_contracts')
                .select(`
            *,
            customers ( customer_name, phone_number, gstin )
          `)
                .eq('organization_id', organizationId)
                .order('end_date', { ascending: true })
                .limit(200),
            supabaseService
                .from('audit_logs')
                .select('id, details, timestamp, entity_id')
                .eq('organization_id', organizationId)
                .eq('action', 'CRM_AMC_SAVE')
                .order('timestamp', { ascending: false })
                .limit(200),
        ]);
        const map = new Map();
        if (!tableRes.error && tableRes.data) {
            for (const c of tableRes.data) {
                const endMs = new Date(c.end_date).getTime();
                const daysToExpiry = Math.ceil((endMs - todayMs) / (1000 * 60 * 60 * 24));
                let status = c.status;
                if (daysToExpiry < 0 && status !== 'Renewed' && status !== 'Terminated')
                    status = 'Expired';
                else if (daysToExpiry <= 30 && daysToExpiry >= 0 && status === 'Active')
                    status = 'Expiring Soon';
                map.set(c.id, {
                    ...c,
                    status,
                    days_to_expiry: daysToExpiry,
                    customer_name: c.customers?.customer_name,
                    customer_phone: c.customers?.phone_number,
                    customer_company: c.customers?.gstin,
                    contract_value: parseFloat(c.contract_value || '0') || 0,
                });
            }
        }
        if (!auditRes.error && auditRes.data) {
            for (const l of auditRes.data) {
                const c = l.details;
                const amcKey = c?.id || l.entity_id;
                if (amcKey && !map.has(amcKey)) {
                    const endMs = new Date(c.end_date).getTime();
                    const daysToExpiry = Math.ceil((endMs - todayMs) / (1000 * 60 * 60 * 24));
                    let status = c.status;
                    if (daysToExpiry < 0 && status !== 'Renewed' && status !== 'Terminated')
                        status = 'Expired';
                    else if (daysToExpiry <= 30 && daysToExpiry >= 0 && status === 'Active')
                        status = 'Expiring Soon';
                    map.set(amcKey, {
                        ...c,
                        id: amcKey,
                        status,
                        days_to_expiry: daysToExpiry,
                        created_at: c.created_at || l.timestamp,
                    });
                }
            }
        }
        return Array.from(map.values());
    });
    if (customerId) {
        return allContracts.filter((c) => c.customer_id === customerId);
    }
    return allContracts;
}
export async function createAmcContract(contract) {
    const newId = crypto.randomUUID();
    const payload = {
        ...contract,
        id: newId,
        contract_value: Math.max(0, contract.contract_value || 0),
        service_visits_allowed: contract.service_visits_allowed || 4,
        service_visits_completed: 0,
        covered_devices_count: contract.covered_devices_count || 1,
        status: contract.status || 'Active',
        payment_status: contract.payment_status || 'Paid',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
    };
    let tableSuccess = false;
    try {
        const { data, error } = await supabaseService
            .from('amc_contracts')
            .insert([payload])
            .select()
            .single();
        if (!error && data)
            tableSuccess = true;
    }
    catch (err) {
        console.warn('Direct insert into amc_contracts failed, using audit fallback:', err);
    }
    try {
        const { error: insErr } = await supabaseService.from('audit_logs').insert([
            {
                organization_id: contract.organization_id,
                action: 'CRM_AMC_SAVE',
                entity_type: 'CRM_AMC',
                entity_id: newId,
                details: payload,
            },
        ]);
        if (insErr) {
            console.error('Audit fallback insert error for amc_contract:', insErr);
        }
    }
    catch (err) {
        console.warn('Audit fallback notice for amc_contract:', err);
    }
    invalidateCache(`crm:amc:${contract.organization_id}`);
    return payload;
}
export async function incrementAmcVisit(contractId, organizationId) {
    let tableSuccess = false;
    try {
        const { data: contract } = await supabaseService
            .from('amc_contracts')
            .select('service_visits_completed')
            .eq('id', contractId)
            .eq('organization_id', organizationId)
            .single();
        if (contract) {
            await supabaseService
                .from('amc_contracts')
                .update({
                service_visits_completed: (contract.service_visits_completed || 0) + 1,
                updated_at: new Date().toISOString(),
            })
                .eq('id', contractId);
            tableSuccess = true;
        }
    }
    catch (err) {
        console.warn('Error incrementing amc visit:', err);
    }
    try {
        const { data: logs } = await supabaseService
            .from('audit_logs')
            .select('details')
            .eq('organization_id', organizationId)
            .eq('action', 'CRM_AMC_SAVE')
            .eq('entity_id', contractId)
            .order('timestamp', { ascending: false })
            .limit(1);
        const existing = logs?.[0]?.details || { id: contractId, organization_id: organizationId };
        const updated = {
            ...existing,
            service_visits_completed: (existing.service_visits_completed || 0) + 1,
            updated_at: new Date().toISOString(),
        };
        await supabaseService.from('audit_logs').insert([
            {
                organization_id: organizationId,
                action: 'CRM_AMC_SAVE',
                entity_type: 'CRM_AMC',
                entity_id: contractId,
                details: updated,
            },
        ]);
        invalidateCache(`crm:amc:${organizationId}`);
        return true;
    }
    catch (err) {
        invalidateCache(`crm:amc:${organizationId}`);
        return tableSuccess;
    }
}
// ==========================================
// 4. CUSTOMER DEVICES & WARRANTY REGISTRY
// ==========================================
export async function getCustomerDevices(organizationId, customerId) {
    const allDevices = await cachedFetch(`crm:devices:${organizationId}`, 45_000, async () => {
        const [tableRes, auditRes] = await Promise.all([
            supabaseService
                .from('customer_devices')
                .select('*')
                .eq('organization_id', organizationId)
                .order('created_at', { ascending: false })
                .limit(200),
            supabaseService
                .from('audit_logs')
                .select('id, details, timestamp, entity_id')
                .eq('organization_id', organizationId)
                .eq('action', 'CRM_DEVICE_SAVE')
                .order('timestamp', { ascending: false })
                .limit(200),
        ]);
        const map = new Map();
        if (!tableRes.error && tableRes.data) {
            for (const d of tableRes.data)
                map.set(d.id, d);
        }
        if (!auditRes.error && auditRes.data) {
            for (const l of auditRes.data) {
                const d = l.details;
                const devKey = d?.id || l.entity_id;
                if (devKey && !map.has(devKey)) {
                    map.set(devKey, {
                        ...d,
                        id: devKey,
                        created_at: d.created_at || l.timestamp,
                    });
                }
            }
        }
        return Array.from(map.values());
    });
    if (customerId) {
        return allDevices.filter((d) => d.customer_id === customerId);
    }
    return allDevices;
}
export async function registerCustomerDevice(device) {
    const newId = crypto.randomUUID();
    const payload = {
        ...device,
        id: newId,
        created_at: new Date().toISOString(),
    };
    try {
        const { data, error } = await supabaseService
            .from('customer_devices')
            .insert([payload])
            .select()
            .single();
        if (!error && data) {
            invalidateCache(`crm:devices:${device.organization_id}`);
            return data;
        }
    }
    catch (err) {
        console.warn('Direct insert into customer_devices failed, using audit fallback:', err);
    }
    try {
        const { error: insErr } = await supabaseService.from('audit_logs').insert([
            {
                organization_id: device.organization_id,
                action: 'CRM_DEVICE_SAVE',
                entity_type: 'CRM_DEVICE',
                entity_id: newId,
                details: payload,
            },
        ]);
        if (insErr) {
            console.error('Audit fallback insert error for customer_device:', insErr);
        }
    }
    catch (err) {
        console.warn('Audit fallback notice for customer_device:', err);
    }
    invalidateCache(`crm:devices:${device.organization_id}`);
    return payload;
}
export function buildWhatsAppUrl(phone, templateType, vars) {
    const cleanPhone = (phone || '').replace(/\D/g, '');
    if (!cleanPhone)
        return '#';
    const custName = vars.customerName || 'Customer';
    let msg = '';
    switch (templateType) {
        case 'payment_reminder':
            msg = `Dear ${custName}, this is a gentle reminder from Gnapika Computer Services regarding your pending balance of ₹${(vars.balanceDue || 0).toFixed(2)} against Bill #${vars.invoiceNumber || ''}. Kindly arrange for the payment at your earliest convenience. Thank you!`;
            break;
        case 'service_ready':
            msg = `Hello ${custName}, great news! Your device (${vars.deviceModel || 'device'}) is fully serviced and ready for pickup at Gnapika Computer Services! Service Bill: ₹${(vars.grandTotal || 0).toFixed(2)}. Service Ref: #${vars.serviceRefNumber || ''}. Thank you!`;
            break;
        case 'service_status':
            msg = `Hello ${custName}, regarding your service ticket #${vars.serviceRefNumber || ''} (${vars.deviceModel || 'device'}): your repair status is currently: *${vars.serviceStatus || 'In Progress'}*. We will notify you once ready!`;
            break;
        case 'quotation_followup':
            msg = `Dear ${custName}, we hope you are doing well. We are following up regarding Quotation #${vars.quotationNumber || ''} for ${vars.companyName || 'your company'} (Total: ₹${(vars.grandTotal || 0).toFixed(2)}). Please let us know if you require any adjustments or wish to proceed. Regards, Gnapika Computer Services.`;
            break;
        case 'amc_renewal':
            msg = `Dear ${custName}, your Annual Maintenance Contract (AMC #${vars.contractNumber || ''} - ${vars.contractTitle || 'IT Support'}) is expiring on *${vars.expiryDate || ''}*. Kindly renew to ensure uninterrupted hardware and network maintenance. Thank you, Gnapika Computer Services!`;
            break;
        case 'amc_visit_schedule':
            msg = `Dear ${custName}, a routine AMC maintenance service visit is scheduled for your premises. Routine maintenance visits completed so far: ${vars.visitsDone || 0} of ${vars.visitsAllowed || 4}. Gnapika Computer Services team.`;
            break;
        case 'general_greeting':
        default:
            msg = `Hello ${custName}, greetings from Gnapika Computer Services! Please let us know how we can assist you today.`;
            break;
    }
    const encoded = encodeURIComponent(msg);
    const fullPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone;
    return `https://wa.me/${fullPhone}?text=${encoded}`;
}
