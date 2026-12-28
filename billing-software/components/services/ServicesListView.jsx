'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { Wrench, Plus, Eye, Search, X } from 'lucide-react';
import { PaginationControls } from '@/components/common/PaginationControls';
const STATUS_TABS = [
    { label: 'All Jobs', value: 'ALL' },
    { label: 'Active / Pending', value: 'ACTIVE' },
    { label: 'Received', value: 'Received' },
    { label: 'In Progress', value: 'In Progress' },
    { label: 'Completed', value: 'Completed' },
    { label: 'Delivered', value: 'Delivered' },
];
export function ServicesListView({ initialServices, initialTotal }) {
    const [services, setServices] = useState(initialServices);
    const [totalItems, setTotalItems] = useState(initialTotal);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('ALL');
    const [loading, setLoading] = useState(false);
    const isFirstRender = useRef(true);
    const abortRef = useRef(null);
    const fetchServices = useCallback(async (targetPage, targetLimit, targetQ, targetStatus) => {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        try {
            const params = new URLSearchParams({
                paginated: '1',
                page: String(targetPage),
                limit: String(targetLimit),
                status: targetStatus,
            });
            if (targetQ.trim())
                params.set('q', targetQ.trim());
            const res = await fetch(`/api/services?${params.toString()}`, {
                signal: controller.signal,
            });
            if (res.ok) {
                const json = await res.json();
                setServices(json.data || []);
                setTotalItems(json.total ?? 0);
            }
        }
        catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('Services search error:', err);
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
            fetchServices(page, pageSize, searchTerm, statusFilter);
        }, 150);
        return () => clearTimeout(timer);
    }, [page, pageSize, searchTerm, statusFilter, fetchServices]);
    const statusColors = {
        Received: 'bg-blue-100 text-blue-800 dark:bg-blue-950/40 dark:text-blue-300',
        Diagnosing: 'bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
        'In Progress': 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300',
        'Waiting for Parts': 'bg-purple-100 text-purple-800 dark:bg-purple-950/40 dark:text-purple-300',
        Completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
        Delivered: 'bg-teal-100 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300',
        Cancelled: 'bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300',
    };
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    return (<div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-orange-600 dark:text-orange-400 uppercase tracking-wider mb-1">
            <Wrench className="w-4 h-4"/>
            <span>Repairs &amp; Service Center</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-900 dark:text-white">
            Service Management
          </h1>
          <p className="text-sm text-slate-500">
            Track intake jobs, diagnostic progress, parts consumed, and issue dual confirmation slips.
          </p>
        </div>

        <Link href="/dashboard/services/new" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-semibold shadow-xs transition">
          <Plus className="w-4 h-4"/>
          <span>+ Register Service Job</span>
        </Link>
      </div>

      {/* Filter & Instant Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold">
          {STATUS_TABS.map((tab) => (<button key={tab.value} type="button" onClick={() => {
                setStatusFilter(tab.value);
                setPage(1);
            }} className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${statusFilter === tab.value
                ? 'bg-white dark:bg-slate-900 text-orange-600 dark:text-orange-400 shadow-xs font-bold'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}`}>
              {tab.label}
            </button>))}
        </div>

        <div className="relative max-w-sm w-full">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
          <input type="text" value={searchTerm} onChange={(e) => {
            setSearchTerm(e.target.value);
            setPage(1);
        }} placeholder="Instant search Service #, Name, Phone, Model..." className="w-full pl-9 pr-9 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500 text-slate-900 dark:text-white"/>
          {loading ? (<div className="w-3.5 h-3.5 border-2 border-orange-500/30 border-t-orange-500 rounded-full animate-spin absolute right-3 top-1/2 -translate-y-1/2"/>) : searchTerm ? (<button type="button" onClick={() => {
                setSearchTerm('');
                setPage(1);
            }} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
              <X className="w-3.5 h-3.5"/>
            </button>) : null}
        </div>
      </div>

      {/* Services Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/50 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="p-4 pl-6">Service Ref #</th>
                <th className="p-4">Date</th>
                <th className="p-4">Customer</th>
                <th className="p-4">Device</th>
                <th className="p-4">Problem</th>
                <th className="p-4">Status</th>
                <th className="p-4">Technician</th>
                <th className="p-4 pr-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {services.length === 0 ? (<tr>
                  <td colSpan={8} className="text-center py-12 text-slate-400">
                    <Wrench className="w-8 h-8 mx-auto text-slate-300 mb-2"/>
                    No service jobs found matching your filters.
                  </td>
                </tr>) : (services.map((service) => (<tr key={service.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                    <td className="p-4 pl-6 font-mono font-bold text-xs text-orange-600">
                      <Link href={`/dashboard/services/${service.id}`} className="hover:underline">
                        {service.service_ref_number}
                      </Link>
                    </td>
                    <td className="p-4 text-xs text-slate-600 dark:text-slate-400">
                      {new Date(service.created_at).toLocaleDateString()}
                    </td>
                    <td className="p-4 font-semibold text-slate-900 dark:text-white">
                      <div>{service.customers?.customer_name || 'Customer'}</div>
                      <div className="text-xs font-normal text-slate-500 font-mono">
                        {service.customers?.phone_number || '-'}
                      </div>
                    </td>
                    <td className="p-4 text-xs">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {service.company_brand} {service.model}
                      </div>
                      <div className="text-slate-500">{service.device_type}</div>
                    </td>
                    <td className="p-4 max-w-xs text-xs text-slate-600 dark:text-slate-400">
                      <div className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {service.clean_problem_description || service.problem_description}
                      </div>
                      {Array.isArray(service.accessoriesList) && service.accessoriesList.length > 0 && (<div className="text-[10px] text-orange-600 dark:text-orange-400 font-semibold truncate mt-0.5">
                          + {service.accessoriesList.join(', ')}
                        </div>)}
                    </td>
                    <td className="p-4">
                      <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold ${statusColors[service.status] || 'bg-slate-100 text-slate-800'}`}>
                        {service.status}
                      </span>
                    </td>
                    <td className="p-4 text-xs text-slate-600 dark:text-slate-400">
                      {service.user_profiles?.full_name || 'Unassigned'}
                    </td>
                    <td className="p-4 pr-6 text-right">
                      <Link href={`/dashboard/services/${service.id}`} className="inline-flex items-center gap-1 text-xs font-semibold text-orange-600 hover:text-orange-700 transition">
                        <Eye className="w-3.5 h-3.5"/>
                        <span>Manage &amp; Slip</span>
                      </Link>
                    </td>
                  </tr>)))}
            </tbody>
          </table>
        </div>

        <PaginationControls currentPage={page} totalPages={totalPages} totalItems={totalItems} pageSize={pageSize} onPageChange={(p) => setPage(p)} onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
        }} isLoading={loading} itemLabel="service jobs"/>
      </div>
    </div>);
}
