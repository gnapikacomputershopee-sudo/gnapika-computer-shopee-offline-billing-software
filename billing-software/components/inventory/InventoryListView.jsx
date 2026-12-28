'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { Warehouse, Plus, AlertTriangle, CheckCircle, Package, Search, X, } from 'lucide-react';
import { PaginationControls } from '@/components/common/PaginationControls';
import { StockAdjustment } from '@/components/inventory/StockAdjustment';
export function InventoryListView({ initialInventory, initialTotal, initialKpis, branches, }) {
    const [inventory, setInventory] = useState(initialInventory);
    const [totalItems, setTotalItems] = useState(initialTotal);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [searchTerm, setSearchTerm] = useState('');
    const [stockStatus, setStockStatus] = useState('ALL');
    const [branchId, setBranchId] = useState('');
    const [adjustment,setAdjustment]=useState(null);
    const [loading, setLoading] = useState(false);
    const isFirstRender = useRef(true);
    const abortRef = useRef(null);
    const fetchInventory = useCallback(async (targetPage, targetLimit, targetQ, targetStatus, targetBranch) => {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        try {
            const params = new URLSearchParams({
                page: String(targetPage),
                limit: String(targetLimit),
                stockStatus: targetStatus,
            });
            if (targetQ.trim())
                params.set('q', targetQ.trim());
            if (targetBranch)
                params.set('branchId', targetBranch);
            const res = await fetch(`/api/inventory?${params.toString()}`, {
                signal: controller.signal,
            });
            if (res.ok) {
                const json = await res.json();
                setInventory(json.data || []);
                setTotalItems(json.total ?? 0);
            }
        }
        catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('Inventory search error:', err);
            }
        }
        finally {
            if (!controller.signal.aborted)
                setLoading(false);
        }
    }, []);
    useEffect(() => {
        if (isFirstRender.current) {
            isFirstRender.current = false;
            return;
        }
        const timer = setTimeout(() => {
            fetchInventory(page, pageSize, searchTerm, stockStatus, branchId);
        }, 150);
        return () => clearTimeout(timer);
    }, [page, pageSize, searchTerm, stockStatus, branchId, fetchInventory, initialInventory]);
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    return (<div className="space-y-6">
      {adjustment && <StockAdjustment key={adjustment.id} product={adjustment} branch={branchId}
        branches={branches} onClose={()=>setAdjustment(null)} onSave={()=>{
          setAdjustment(null);
          void fetchInventory(page,pageSize,searchTerm,stockStatus,branchId);
        }}/>}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider mb-1">
            <Warehouse className="w-4 h-4"/>
            <span>Warehouse &amp; Stock</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-900 dark:text-white">
            Inventory Management
          </h1>
          <p className="text-sm text-slate-500">
            View shared stock across the desktop and website, or filter by website branch.
          </p>
        </div>

        <Link href="/dashboard/purchases" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold shadow-xs transition">
          <Plus className="w-4 h-4"/>
          <span>+ New Purchase Bill</span>
        </Link>
      </div>

      {/* KPI Cards */}
      <div className={`grid grid-cols-1 ${initialKpis.negativeStockCount > 0 ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-4`}>
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <div className="text-xs font-semibold text-slate-500 uppercase">Tracked SKUs</div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {initialKpis.totalItems}
          </div>
        </div>
        {initialKpis.negativeStockCount > 0 && (<div className="p-4 bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-900/60 rounded-2xl shadow-xs">
            <div className="text-xs font-semibold text-rose-700 dark:text-rose-400 uppercase flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5"/>
              <span>Negative Stock</span>
            </div>
            <div className="text-2xl font-bold text-rose-900 dark:text-rose-300 mt-1">
              {initialKpis.negativeStockCount}
            </div>
            <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-0.5">
              Billed ahead of inward receipt
            </div>
          </div>)}
        <div className="p-4 bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded-2xl shadow-xs">
          <div className="text-xs font-semibold text-amber-700 dark:text-amber-400 uppercase flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5"/>
            <span>Low Stock (&le; 10 units)</span>
          </div>
          <div className="text-2xl font-bold text-amber-900 dark:text-amber-300 mt-1">
            {initialKpis.lowStockCount}
          </div>
        </div>
        <div className="p-4 bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xs">
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase">
            Out of Stock (0)
          </div>
          <div className="text-2xl font-bold text-slate-900 dark:text-white mt-1">
            {initialKpis.outOfStockCount}
          </div>
        </div>
      </div>

      {/* Filters & Instant Search */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold">
            {[
            { label: 'All Stock', value: 'ALL' },
            ...(initialKpis.negativeStockCount > 0 ? [{ label: 'Negative', value: 'NEGATIVE' }] : []),
            { label: 'Low (1-10)', value: 'LOW' },
            { label: 'Out (0)', value: 'OUT' },
            { label: 'In Stock (>10)', value: 'IN' },
        ].map((tab) => (<button key={tab.value} type="button" onClick={() => {
                setStockStatus(tab.value);
                setPage(1);
            }} className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${stockStatus === tab.value
                ? 'bg-white dark:bg-slate-900 text-emerald-600 dark:text-emerald-400 shadow-xs font-bold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}`}>
                {tab.label}
              </button>))}
          </div>

          {branches.length > 1 && (<select value={branchId} onChange={(e) => {
                setBranchId(e.target.value);
                setPage(1);
            }} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
              <option value="">All Branches</option>
              {branches.map((b) => (<option key={b.id} value={b.id}>
                  {b.name}
                </option>))}
            </select>)}
        </div>

        <div className="relative max-w-sm w-full">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
          <input type="text" value={searchTerm} onChange={(e) => {
            setSearchTerm(e.target.value);
            setPage(1);
        }} placeholder="Instant search by Product Name or SKU..." className="w-full pl-9 pr-9 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 text-slate-900 dark:text-white"/>
          {loading ? (<div className="w-3.5 h-3.5 border-2 border-emerald-500/30 border-t-emerald-500 rounded-full animate-spin absolute right-3 top-1/2 -translate-y-1/2"/>) : searchTerm ? (<button type="button" onClick={() => {
                setSearchTerm('');
                setPage(1);
            }} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
              <X className="w-3.5 h-3.5"/>
            </button>) : null}
        </div>
      </div>

      {/* Inventory Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/50 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="p-4 pl-6">Product &amp; Model</th>
                <th className="p-4">SKU</th>
                <th className="p-4">Category</th>
                <th className="p-4">Branch</th>
                <th className="p-4 text-right">Current Stock</th>
                <th className="p-4 text-center">Status</th>
                <th className="p-4 pr-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {inventory.length === 0 ? (<tr>
                  <td colSpan={7} className="text-center py-12 text-slate-400">
                    <Package className="w-8 h-8 mx-auto text-slate-300 mb-2"/>
                    No inventory records found matching your search or filter.
                  </td>
                </tr>) : (inventory.map((item) => {
            const stock = parseFloat(item.current_stock || '0');
            const isNegative = stock < 0;
            const isLow = stock > 0 && stock <= 10;
            const isOut = stock === 0;
            return (<tr key={item.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                      <td className="p-4 pl-6 font-semibold text-slate-900 dark:text-white">
                        {item.products?.name || 'Unnamed Product'}
                      </td>
                      <td className="p-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                        {item.products?.sku || 'N/A'}
                      </td>
                      <td className="p-4 text-slate-600 dark:text-slate-400">
                        {item.products?.product_categories?.name || 'General'}
                      </td>
                      <td className="p-4 text-slate-600 dark:text-slate-400">
                        {item.branches?.name || 'Main Store'}
                      </td>
                      <td className={`p-4 text-right font-mono font-bold ${isNegative ? 'text-rose-600 dark:text-rose-400' : 'text-slate-900 dark:text-white'}`}>
                        {stock.toLocaleString()}
                      </td>
                      <td className="p-4 text-center">
                        {isNegative ? (<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                            <AlertTriangle className="w-3 h-3 text-rose-600"/>
                            Negative ({stock})
                          </span>) : isOut ? (<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            Out of Stock
                          </span>) : isLow ? (<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300">
                            Low Stock
                          </span>) : (<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300">
                            <CheckCircle className="w-3 h-3"/>
                            In Stock
                          </span>)}
                      </td>
                      <td className="p-4 pr-6 text-right">
                        <button type="button" className="mr-3 whitespace-nowrap text-xs font-semibold text-emerald-700 underline"
                          onClick={()=>setAdjustment(item.products)}>Adjust</button>
                        {isNegative ? (<Link href="/dashboard/purchases" className="text-xs font-semibold text-rose-600 hover:text-rose-700 transition">
                            + Inward Stock &rarr;
                          </Link>) : (<Link href="/dashboard/billing/new" className="text-xs font-semibold text-indigo-600 hover:text-indigo-700 transition">
                            Bill Item &rarr;
                          </Link>)}
                      </td>
                    </tr>);
        }))}
            </tbody>
          </table>
        </div>

        <PaginationControls currentPage={page} totalPages={totalPages} totalItems={totalItems} pageSize={pageSize} onPageChange={(p) => setPage(p)} onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
        }} isLoading={loading} itemLabel="inventory SKUs"/>
      </div>
    </div>);
}
