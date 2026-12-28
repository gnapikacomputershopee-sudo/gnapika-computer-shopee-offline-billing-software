// app/dashboard/inventory/page.tsx
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { supabaseService } from '@/lib/supabase';
import { InventoryListView } from '@/components/inventory/InventoryListView';
import { sharedInventory, inventoryStats } from '@/lib/sharedInventory';
export const dynamic = 'force-dynamic';
const INITIAL_PAGE_SIZE = 25;
async function getInventoryData() {
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    const orgId = context.organization_id;
    if (!context.isOwner && !hasPermission(context.permissions,'inventory')) redirect('/dashboard');
    const [branches,inventory,kpis]=await Promise.all([
        supabaseService.from('branches').select('id,name').eq('organization_id',orgId).order('name'),
        sharedInventory(orgId,{limit:INITIAL_PAGE_SIZE}),
        inventoryStats(orgId),
    ]);
    if (branches.error) throw branches.error;
    return {inventory:inventory.data,total:inventory.total,kpis,branches:branches.data};

}
export default async function InventoryPage() {
    const { inventory, total, kpis, branches } = await getInventoryData();
    return (<div className="p-6 md:p-8">
      <div className="mb-4 flex justify-end"><Link href="/dashboard/inventory/catalog" className="rounded-md border px-4 py-2 text-sm font-medium hover:bg-muted">Product catalog</Link></div>
      <InventoryListView initialInventory={inventory} initialTotal={total} initialKpis={kpis} branches={branches}/>
    </div>);
}
