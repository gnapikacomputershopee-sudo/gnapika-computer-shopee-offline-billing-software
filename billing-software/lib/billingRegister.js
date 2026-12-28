import { supabaseService } from '@/lib/supabase'

export async function billingRegister(org, { from = 0, limit = 25, term = '', status = 'ALL', includeItems = true } = {}) {
    let query = supabaseService.from('billing_register')
        .select('id,desktop_source_id,invoice_number,invoice_date,total_grand_amount,amount_paid,balance_due,payment_method,customers', { count: 'exact' })
        .eq('organization_id', org)
    if (status === 'DUE') query = query.gt('balance_due', 0)
    if (status === 'PAID') query = query.lte('balance_due', 0)
    if (term) query = query.ilike('search_text', '%' + term.slice(0, 100).replace(/[\\%_*]/g, '\\$&') + '%')

    const { data, count, error } = await query.order('invoice_date', { ascending: false })
        .order('invoice_number', { ascending: false }).order('id').order('desktop_source_id')
        .range(from, from + limit - 1)
    if (error) throw error

    const desktop = data.filter(row => row.desktop_source_id)
    const website = data.filter(row => !row.desktop_source_id)
    const counts = new Map()
    if (includeItems && website.length) {
        const { data: items, error: itemsError } = await supabaseService
            .from('invoices').select('id,invoice_items(count)').eq('organization_id',org).in('id',website.map(row => row.id))
        if (itemsError) throw itemsError
        for (const item of items) counts.set(item.id, item.invoice_items?.[0]?.count ?? 0)
    }
    if (includeItems && desktop.length) {
        const { data: rows, error: linesError } = await supabaseService.from('desktop_synced_invoices')
            .select('invoice_id,source_id,lines:invoice->lines').eq('organization_id',org).in('invoice_id',desktop.map(row => row.id))
        if (linesError) throw linesError
        for (const row of rows) counts.set(row.source_id+'/'+row.invoice_id, row.lines?.length ?? 0)
    }
    return { data: data.map(invoice => {
        const source = invoice.desktop_source_id
        return { ...invoice, rowKey: source ? source+'/'+invoice.id : invoice.id,
            itemCount: counts.get(source ? source+'/'+invoice.id : invoice.id) ?? 0,
            href: source ? '/dashboard/billing/desktop?source='+source+'&invoice='+invoice.id : '/dashboard/billing/'+invoice.id }
    }), total: count ?? 0 }
}

export async function billingRegisterTotals(org) {
    const { data, error } = await supabaseService.rpc('billing_register_totals', { p_org: org }).single()
    if (error) throw error
    return { invoiceCount: Number(data.invoice_count), dueCount: Number(data.due_count),
        totalSales: Number(data.billed), totalPaid: Number(data.paid), totalDue: Number(data.due) }
}
