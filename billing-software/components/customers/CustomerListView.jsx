'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Users, UserPlus, Phone, Mail, FileText, Eye, Search, AlertTriangle, CheckCircle2, TrendingUp, Receipt, PlusCircle, X, } from 'lucide-react';
import { formatCurrency } from '@/lib/formatters';
import { PaymentCollectionModal } from '@/components/billing/PaymentCollectionModal';
import { PaginationControls } from '@/components/common/PaginationControls';
export function CustomerListView({ initialCustomers, initialTotal, initialKpis, }) {
    const router = useRouter();
    const [customers, setCustomers] = useState(initialCustomers);
    const [totalItems, setTotalItems] = useState(initialTotal ?? initialCustomers.length);
    const [kpis, setKpis] = useState(initialKpis || {
        totalCustomersCount: initialCustomers.length,
        totalOutstandingCustomerDues: initialCustomers.reduce((sum, c) => sum + (c.invoices || []).reduce((s, inv) => s + (parseFloat(inv.balance_due || '0') || 0), 0), 0),
        customersWithDuesCount: initialCustomers.filter((c) => (c.invoices || []).some((inv) => (parseFloat(inv.balance_due || '0') || 0) > 0)).length,
        clearedCustomersCount: initialCustomers.filter((c) => !(c.invoices || []).some((inv) => (parseFloat(inv.balance_due || '0') || 0) > 0)).length,
    });
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterMode, setFilterMode] = useState('ALL');
    const [loading, setLoading] = useState(false);
    const [collectInvoice, setCollectInvoice] = useState(null);
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const isFirstRender = useRef(true);
    const abortRef = useRef(null);
    useEffect(() => {
        if (initialKpis) setKpis(initialKpis);
    }, [initialKpis]);
    const fetchCustomers = useCallback(async (targetPage, targetLimit, targetQ, targetFilter) => {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        try {
            const params = new URLSearchParams({
                paginated: '1',
                page: String(targetPage),
                limit: String(targetLimit),
                filter: targetFilter,
            });
            if (targetQ.trim())
                params.set('q', targetQ.trim());
            const res = await fetch(`/api/customers?${params.toString()}`, {
                signal: controller.signal,
            });
            if (res.ok) {
                const json = await res.json();
                setCustomers(json.data || []);
                setTotalItems(json.total ?? 0);
            }
        }
        catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('Customers search error:', err);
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
            fetchCustomers(page, pageSize, searchTerm, filterMode);
        }, 150);
        return () => clearTimeout(timer);
    }, [page, pageSize, searchTerm, filterMode, fetchCustomers]);
    const customerStats = customers.map((c) => {
        const invs = c.invoices || [];
        const totalBilled = invs.reduce((sum, inv) => sum + (parseFloat(inv.total_grand_amount || '0') || 0), 0);
        const totalPaid = invs.reduce((sum, inv) => sum + (parseFloat(inv.amount_paid || '0') || 0), 0);
        const totalDue = invs.reduce((sum, inv) => sum + (parseFloat(inv.balance_due || '0') || 0), 0);
        const dueInvoices = invs.filter((inv) => parseFloat(inv.balance_due || '0') > 0);
        return {
            ...c,
            totalBilled,
            totalPaid,
            totalDue,
            dueInvoices,
            hasDue: totalDue > 0,
        };
    });
    const handleOpenPayment = (customer) => {
        if (customer.dueInvoices && customer.dueInvoices.length > 0) {
            const inv = customer.dueInvoices[0];
            setCollectInvoice({
                ...inv,
                customers: {
                    id: customer.id,
                    customer_name: customer.customer_name,
                    phone_number: customer.phone_number,
                },
            });
            setIsPaymentModalOpen(true);
        }
    };
    const handlePaymentSuccess = (updatedInvoice, receipt) => {
        const updatedKey = updatedInvoice.rowKey ||
            (updatedInvoice.desktop_source_id ? `${updatedInvoice.desktop_source_id}/${updatedInvoice.id}` : updatedInvoice.id);
        const collected = Number(receipt?.amount || 0);
        let customerCleared = false;
        setCustomers((prev) => prev.map((c) => {
            if (!c.invoices)
                return c;
            const prevDue = c.invoices.reduce((s, inv) => s + (parseFloat(inv.balance_due || '0') || 0), 0);
            const updatedInvoices = c.invoices.map((inv) => {
                const key = inv.rowKey || (inv.desktop_source_id ? `${inv.desktop_source_id}/${inv.id}` : inv.id);
                return key === updatedKey ? { ...inv, ...updatedInvoice, desktop_source_id: inv.desktop_source_id, rowKey: inv.rowKey } : inv;
            });
            const nextDue = updatedInvoices.reduce((s, inv) => s + (parseFloat(inv.balance_due || '0') || 0), 0);
            if (prevDue > 0 && nextDue <= 0) customerCleared = true;
            return { ...c, invoices: updatedInvoices };
        }));
        if (collected > 0 && receipt?.created !== false) {
            setKpis((prev) => ({
                ...prev,
                totalOutstandingCustomerDues: Math.max(0, Math.round((prev.totalOutstandingCustomerDues - collected) * 100) / 100),
                customersWithDuesCount: customerCleared ? Math.max(0, prev.customersWithDuesCount - 1) : prev.customersWithDuesCount,
                clearedCustomersCount: customerCleared ? prev.clearedCustomersCount + 1 : prev.clearedCustomersCount,
            }));
        }
        router.refresh();
    };
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    return (<div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-primary uppercase tracking-wider mb-1">
            <Users className="w-4 h-4"/>
            <span>Customer Directory</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-900 dark:text-white">
            Customers &amp; Ledger Dues
          </h1>
          <p className="text-sm text-slate-500">
            Manage client profiles, review past billing &amp; service history, and collect outstanding due balances.
          </p>
        </div>

        <Link href="/dashboard/customers/new" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-semibold shadow-xs transition">
          <UserPlus className="w-4 h-4"/>
          <span>+ Add Customer</span>
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Customers</span>
            <div className="p-1.5 rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40">
              <Users className="w-4 h-4"/>
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1">
            {kpis.totalCustomersCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Active CRM contacts</div>
        </div>

        <div className="p-4 bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-rose-700 dark:text-rose-400 uppercase tracking-wider">
              Customer Dues
            </span>
            <div className="p-1.5 rounded-lg bg-rose-100 text-rose-600 dark:bg-rose-900/40">
              <TrendingUp className="w-4 h-4"/>
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-rose-600 dark:text-rose-400 mt-1">
            {formatCurrency(kpis.totalOutstandingCustomerDues)}
          </div>
          <div className="text-[11px] text-rose-600/80 dark:text-rose-400/80 mt-0.5">
            Pending collection
          </div>
        </div>

        <div className="p-4 bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 uppercase tracking-wider">
              Clients with Dues
            </span>
            <div className="p-1.5 rounded-lg bg-amber-100 text-amber-600 dark:bg-amber-900/40">
              <Receipt className="w-4 h-4"/>
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-amber-700 dark:text-amber-300 mt-1">
            {kpis.customersWithDuesCount}
          </div>
          <div className="text-[11px] text-amber-600/80 mt-0.5">Customers needing follow-up</div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Cleared Accounts</span>
            <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40">
              <CheckCircle2 className="w-4 h-4"/>
            </div>
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
            {kpis.clearedCustomersCount}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Zero balance accounts</div>
        </div>
      </div>

      {/* Filter Tabs & Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold">
          <button type="button" onClick={() => {
            setFilterMode('ALL');
            setPage(1);
        }} className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${filterMode === 'ALL'
            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}`}>
            All Customers ({kpis.totalCustomersCount})
          </button>
          <button type="button" onClick={() => {
            setFilterMode('DUE');
            setPage(1);
        }} className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${filterMode === 'DUE'
            ? 'bg-rose-500 text-white shadow-xs font-bold'
            : 'text-rose-600 dark:text-rose-400 hover:text-rose-700'}`}>
            <span>Customers with Dues ({kpis.customersWithDuesCount})</span>
            {kpis.customersWithDuesCount > 0 && (<span className="w-2 h-2 rounded-full bg-white animate-pulse"/>)}
          </button>
          <button type="button" onClick={() => {
            setFilterMode('CLEARED');
            setPage(1);
        }} className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${filterMode === 'CLEARED'
            ? 'bg-emerald-600 text-white shadow-xs font-bold'
            : 'text-emerald-600 dark:text-emerald-400 hover:text-emerald-700'}`}>
            Cleared ({kpis.clearedCustomersCount})
          </button>
        </div>

        {/* Instant Search Input */}
        <div className="relative max-w-sm w-full">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
          <input type="text" value={searchTerm} onChange={(e) => {
            setSearchTerm(e.target.value);
            setPage(1);
        }} placeholder="Instant search by name, phone, GSTIN..." className="w-full pl-9 pr-9 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary text-slate-900 dark:text-white"/>
          {loading ? (<div className="w-3.5 h-3.5 border-2 border-primary/30 border-t-primary rounded-full animate-spin absolute right-3 top-1/2 -translate-y-1/2"/>) : searchTerm ? (<button type="button" onClick={() => {
                setSearchTerm('');
                setPage(1);
            }} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
              <X className="w-3.5 h-3.5"/>
            </button>) : null}
        </div>
      </div>

      {/* Customers Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/50 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="p-4 pl-6">Customer</th>
                <th className="p-4">Phone</th>
                <th className="p-4">Email / GSTIN</th>
                <th className="p-4 text-center">Invoices</th>
                <th className="p-4 text-right">Total Billed</th>
                <th className="p-4 text-right">Outstanding Due</th>
                <th className="p-4 pr-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {customerStats.length === 0 ? (<tr>
                  <td colSpan={7} className="text-center py-12 text-slate-400">
                    <Users className="w-8 h-8 mx-auto text-slate-300 mb-2"/>
                    No customers found matching the criteria.
                  </td>
                </tr>) : (customerStats.map((c) => {
            const invoiceCount = c.invoices?.length || 0;
            return (<tr key={c.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                      <td className="p-4 pl-6">
                        <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2.5">
                          <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-primary flex items-center justify-center font-bold text-xs shrink-0">
                            {c.customer_name?.substring(0, 2).toUpperCase() || 'CU'}
                          </div>
                          <div>
                            <Link href={`/dashboard/customers/${c.id}`} className="hover:text-primary transition font-bold">
                              {c.customer_name}
                            </Link>
                            {c.address && (<div className="text-[11px] font-normal text-slate-400 truncate max-w-xs">
                                {c.address}
                              </div>)}
                          </div>
                        </div>
                      </td>
                      <td className="p-4 font-mono text-xs text-slate-600 dark:text-slate-400">
                        {c.phone_number ? (<span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200">
                            <Phone className="w-3 h-3 text-slate-400"/>
                            {c.phone_number}
                          </span>) : ('-')}
                      </td>
                      <td className="p-4 text-xs text-slate-600 dark:text-slate-400">
                        {c.email && (<div className="inline-flex items-center gap-1">
                            <Mail className="w-3 h-3 text-slate-400"/>
                            {c.email}
                          </div>)}
                        {c.gstin && (<div className="font-mono text-[10px] text-slate-400 mt-0.5">
                            GSTIN: {c.gstin}
                          </div>)}
                        {!c.email && !c.gstin && '-'}
                      </td>
                      <td className="p-4 text-center">
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300">
                          <FileText className="w-3 h-3"/>
                          {invoiceCount}
                        </span>
                      </td>
                      <td className="p-4 text-right font-mono font-semibold text-slate-800 dark:text-slate-200">
                        {formatCurrency(c.totalBilled)}
                      </td>
                      <td className="p-4 text-right">
                        {c.hasDue ? (<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-black bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-300 dark:border-rose-800 font-mono">
                            <AlertTriangle className="w-3 h-3 text-rose-600"/>
                            {formatCurrency(c.totalDue)} Due
                          </span>) : (<span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-600">
                            <CheckCircle2 className="w-3.5 h-3.5"/>
                            <span>Cleared</span>
                          </span>)}
                      </td>
                      <td className="p-4 pr-6 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {c.hasDue && (<button type="button" onClick={() => handleOpenPayment(c)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition shadow-xs cursor-pointer" title="Collect payment on oldest due bill">
                              <PlusCircle className="w-3.5 h-3.5"/>
                              <span>Collect</span>
                            </button>)}
                          <Link href={`/dashboard/customers/${c.id}`} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-300 transition">
                            <Eye className="w-3.5 h-3.5 text-primary"/>
                            <span>360 Profile</span>
                          </Link>
                        </div>
                      </td>
                    </tr>);
        }))}
            </tbody>
          </table>
        </div>

        <PaginationControls currentPage={page} totalPages={totalPages} totalItems={totalItems} pageSize={pageSize} onPageChange={(p) => setPage(p)} onPageSizeChange={(sz) => {
            setPageSize(sz);
            setPage(1);
        }} isLoading={loading} itemLabel="customers"/>
      </div>

      <PaymentCollectionModal invoice={collectInvoice} isOpen={isPaymentModalOpen} onClose={() => {
            setIsPaymentModalOpen(false);
            setCollectInvoice(null);
        }} onPaymentSuccess={handlePaymentSuccess}/>
    </div>);
}
