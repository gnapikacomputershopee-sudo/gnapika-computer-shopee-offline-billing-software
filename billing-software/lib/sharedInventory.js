import { supabaseService } from '@/lib/supabase';

export function inventoryQuery(shop,branch) {
    let query=supabaseService.from('shared_inventory')
        .select('id,product_id,branch_id,current_stock,name,sku,category_name,branch_name',{count:'exact'})
        .eq('organization_id',shop);
    return branch ? query.eq('branch_id',branch) : query.is('branch_id',null);
}

export async function sharedInventory(shop,{branch='',term='',status='ALL',from=0,limit=25}={}) {
    let query=inventoryQuery(shop,branch);
    if (term) {
        const pattern='%'+term.slice(0,100).replace(/[\\%_*]/g,'\\$&')+'%';
        const quoted='"'+pattern.replace(/[\\"]/g,'\\$&')+'"';
        query=query.or('name.ilike.'+quoted+',sku.ilike.'+quoted);
    }
    if (status==='NEGATIVE') query=query.lt('current_stock',0);
    if (status==='OUT') query=query.eq('current_stock',0);
    if (status==='LOW') query=query.gt('current_stock',0).lte('current_stock',10);
    if (status==='IN') query=query.gt('current_stock',10);
    const { data,count,error }=await query.order('current_stock').order('id').range(from,from+limit-1);
    if (error) throw error;
    return {data:data.map(row=>({...row,
        products:{id:row.product_id,name:row.name,sku:row.sku,product_categories:{name:row.category_name}},
        branches:{id:row.branch_id,name:row.branch_name},
    })),total:count ?? 0};
}

export async function inventoryStats(shop) {
    const query=()=>supabaseService.from('shared_inventory').select('id',{count:'exact',head:true})
        .eq('organization_id',shop).is('branch_id',null);
    const results=await Promise.all([query(),query().lt('current_stock',0),query().gt('current_stock',0).lte('current_stock',10),query().eq('current_stock',0)]);
    const failure=results.find(row=>row.error);
    if (failure) throw failure.error;
    const [totalItems,negativeStockCount,lowStockCount,outOfStockCount]=results.map(row=>row.count ?? 0);
    return {totalItems,negativeStockCount,lowStockCount,outOfStockCount};
}
