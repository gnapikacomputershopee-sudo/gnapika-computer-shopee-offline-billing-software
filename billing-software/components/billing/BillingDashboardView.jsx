'use client';
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Receipt, Plus, Eye, Search, CheckCircle2, AlertTriangle, Clock, PlusCircle, Share2, X, } from 'lucide-react';
import { formatCurrency } from '@/lib/formatters';
import { PaymentCollectionModal } from '@/components/billing/PaymentCollectionModal';
import { ShareModal } from '@/components/common/ShareModal';
import { PaginationControls } from '@/components/common/PaginationControls';

function computeKpis(list) {
    const dueInvoicesCount = list.filter((inv) => (parseFloat(inv.balance_due || '0') || 0) > 0).length;
    return {
        totalInvoicesCount: list.length,
        totalSalesAmount: list.reduce((sum, inv) => sum + (parseFloat(inv.total_grand_amount || '0') || 0), 0),
        totalCollectedAmount: list.reduce((sum, inv) => sum + (parseFloat(inv.amount_paid || '0') || 0), 0),
        totalOutstandingDue: list.reduce((sum, inv) => sum + (parseFloat(inv.balance_due || '0') || 0), 0),
        dueInvoicesCount,
        paidInvoicesCount: list.length - dueInvoicesCount,
    };
}

export function BillingDashboardView({ initialInvoices, initialTotal, initialKpis, }) {
    const router = useRouter();
    const [invoices, setInvoices] = useState(initialInvoices);
    const [totalItems, setTotalItems] = useState(initialTotal ?? initialInvoices.length);
    const [kpis, setKpis] = useState(initialKpis || computeKpis(initialInvoices));
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(25);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('ALL');
    const [loading, setLoading] = useState(false);
    const [selectedInvoiceForPayment, setSelectedInvoiceForPayment] = useState(null);
    const [invoiceToShare, setInvoiceToShare] = useState(null);
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const isFirstRender = useRef(true);
    const abortRef = useRef(null);

    useEffect(() => {
        if (initialKpis) setKpis(initialKpis);
    }, [initialKpis]);

    useEffect(() => {
        if (page === 1 && pageSize === 25 && !searchTerm.trim() && statusFilter === 'ALL') {
            setInvoices(initialInvoices);
            setTotalItems(initialTotal ?? initialInvoices.length);
        }
    }, [initialInvoices, initialTotal, page, pageSize, searchTerm, statusFilter]);

    const fetchInvoices = useCallback(async (targetPage, targetLimit, targetQ, targetStatus) => {
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setLoading(true);
        try {
            const params = new URLSearchParams({
                page: String(targetPage),
                limit: String(targetLimit),
                status: targetStatus,
            });
            if (targetQ.trim())
                params.set('q', targetQ.trim());
            const res = await fetch(`/api/billing?${params.toString()}`, {
                signal: controller.signal,
            });
            if (res.ok) {
                const json = await res.json();
                setInvoices(json.data || []);
                setTotalItems(json.total ?? 0);
            }
        }
        catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('Billing fetch error:', err);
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
            fetchInvoices(page, pageSize, searchTerm, statusFilter);
        }, 150);
        return () => clearTimeout(timer);
    }, [page, pageSize, searchTerm, statusFilter, fetchInvoices]);

    const handleSearchChange = (val) => {
        setSearchTerm(val);
        setPage(1);
    };
    const handleStatusChange = (status) => {
        setStatusFilter(status);
        setPage(1);
    };
    const handleOpenPayment = (invoice) => {
        setSelectedInvoiceForPayment(invoice);
        setIsPaymentModalOpen(true);
    };
    const handlePaymentSuccess = (updatedInvoice, receipt) => {
        const updatedKey = updatedInvoice.rowKey ||
            (updatedInvoice.desktop_source_id ? `${updatedInvoice.desktop_source_id}/${updatedInvoice.id}` : updatedInvoice.id);
        const collected = Number(receipt?.amount || 0);
        const wasSettled = Number(updatedInvoice.balance_due ?? 0) <= 0;
        let becamePaid = false;

        setInvoices((prev) => {
            const next = prev.map((item) => {
                if (item.rowKey !== updatedKey && !(item.id === updatedInvoice.id && !item.desktop_source_id && !updatedInvoice.desktop_source_id)) {
                    return item;
                }
                if ((parseFloat(item.balance_due || '0') || 0) > 0 && wasSettled) {
                    becamePaid = true;
                }
                return {
                    ...item,
                    ...updatedInvoice,
                    rowKey: item.rowKey,
                    href: item.href,
                    itemCount: item.itemCount,
                    desktop_source_id: item.desktop_source_id,
                    customers: updatedInvoice.customers || item.customers,
                };
            });
            if (statusFilter === 'DUE') {
                return next.filter((item) => (parseFloat(item.balance_due || '0') || 0) > 0);
            }
            return next;
        });

        if (collected > 0 && receipt?.created !== false) {
            setKpis((prev) => ({
                ...prev,
                totalCollectedAmount: Math.round((prev.totalCollectedAmount + collected) * 100) / 100,
                totalOutstandingDue: Math.max(0, Math.round((prev.totalOutstandingDue - collected) * 100) / 100),
                dueInvoicesCount: becamePaid ? Math.max(0, prev.dueInvoicesCount - 1) : prev.dueInvoicesCount,
                paidInvoicesCount: becamePaid ? prev.paidInvoicesCount + 1 : prev.paidInvoicesCount,
            }));
        }
        router.refresh();
    };
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    return (<div className="space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider mb-1">
            <Receipt className="w-4 h-4"/>
            <span>Point of Sale &amp; Invoices</span>
          </div>
          <h1 className="text-2xl md:text-3xl font-bold text-slate-900 dark:text-white">
            Billing &amp; Outstanding Dues
          </h1>
          <p className="text-sm text-slate-500">
            Track bill-wise sales, collect multiple installment slots, and monitor customer due balances.
          </p>
        </div>

        <Link href="/dashboard/billing/new" className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-sm font-semibold shadow-xs transition">
          <Plus className="w-4 h-4"/>
          <span>+ New Sale &amp; Bill</span>
        </Link>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Total Sales</div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-slate-900 dark:text-white mt-1">
            {formatCurrency(kpis.totalSalesAmount)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">{kpis.totalInvoicesCount} invoices issued</div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Collected Cash/UPI</div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
            {formatCurrency(kpis.totalCollectedAmount)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">{kpis.paidInvoicesCount} fully paid bills</div>
        </div>

        <div className="p-4 bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/50 rounded-2xl shadow-xs">
          <div className="text-xs font-semibold text-rose-700 dark:text-rose-400 uppercase tracking-wider">
            Total Outstanding Due
          </div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-rose-600 dark:text-rose-400 mt-1">
            {formatCurrency(kpis.totalOutstandingDue)}
          </div>
          <div className="text-[11px] text-rose-600/80 dark:text-rose-400/80 mt-0.5">
            {kpis.dueInvoicesCount} bills pending collection
          </div>
        </div>

        <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Collection Rate</div>
          <div className="text-xl sm:text-2xl font-bold font-mono text-indigo-600 dark:text-indigo-400 mt-1">
            {kpis.totalSalesAmount > 0
            ? Math.round((kpis.totalCollectedAmount / kpis.totalSalesAmount) * 100)
            : 100}%
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">Real-time payment recovery</div>
        </div>
      </div>

      {/* Filter Tabs & Search Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-xs font-semibold">
          <button type="button" onClick={() => handleStatusChange('ALL')} className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${statusFilter === 'ALL'
            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold'
            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'}`}>
            All Bills ({kpis.totalInvoicesCount})
          </button>
          <button type="button" onClick={() => handleStatusChange('DUE')} className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 cursor-pointer ${statusFilter === 'DUE'
            ? 'bg-rose-500 text-white shadow-xs font-bold'
            : 'text-rose-600 dark:text-rose-400 hover:text-rose-700'}`}>
            <span>Due Bills ({kpis.dueInvoicesCount})</span>
            {kpis.dueInvoicesCount > 0 && (<span className="w-2 h-2 rounded-full bg-white animate-pulse"/>)}
          </button>
          <button type="button" onClick={() => handleStatusChange('PAID')} className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${statusFilter === 'PAID'
            ? 'bg-emerald-600 text-white shadow-xs font-bold'
            : 'text-emerald-600 dark:text-emerald-400 hover:text-emerald-700'}`}>
            Fully Paid ({kpis.paidInvoicesCount})
          </button>
        </div>

        {/* Instant Search Bar */}
        <div className="relative max-w-sm w-full">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/>
          <input type="text" value={searchTerm} onChange={(e) => handleSearchChange(e.target.value)} placeholder="Instant search Bill #, Customer or Phone..." className="w-full pl-9 pr-9 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary text-slate-900 dark:text-white"/>
          {loading ? (<div className="w-3.5 h-3.5 border-2 border-primary/30 border-t-primary rounded-full animate-spin absolute right-3 top-1/2 -translate-y-1/2"/>) : searchTerm ? (<button type="button" onClick={() => handleSearchChange('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600">
              <X className="w-3.5 h-3.5"/>
            </button>) : null}
        </div>
      </div>

      {/* Bill-Wise Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl shadow-xs overflow-hidden">
        <div className={`overflow-x-auto transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-800/50 text-xs font-semibold text-slate-500 uppercase tracking-wider">
                <th className="p-4 pl-6">Invoice #</th>
                <th className="p-4">Date</th>
                <th className="p-4">Customer</th>
                <th className="p-4">Items</th>
                <th className="p-4 text-right">Grand Total</th>
                <th className="p-4 text-right">Paid</th>
                <th className="p-4 text-right">Balance Due</th>
                <th className="p-4 text-center">Status</th>
                <th className="p-4 pr-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {invoices.length === 0 ? (<tr>
                  <td colSpan={9} className="text-center py-12 text-slate-400">
                    <Receipt className="w-8 h-8 mx-auto text-slate-300 mb-2"/>
                    No invoices matching the selected filters.
                  </td>
                </tr>) : (invoices.map((invoice) => {
            const grandTotal = parseFloat(invoice.total_grand_amount || '0');
            const paid = parseFloat(invoice.amount_paid !== undefined ? invoice.amount_paid : grandTotal);
            const balanceDue = parseFloat(invoice.balance_due !== undefined
                ? invoice.balance_due
                : Math.max(0, grandTotal - paid).toString());
            const isPaid = balanceDue <= 0;
            const isPartial = !isPaid && paid > 0;
            return (<tr key={invoice.rowKey} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                      <td className="p-4 pl-6 font-mono font-bold text-xs text-slate-900 dark:text-white">
                        <Link href={invoice.href} className="hover:text-primary transition">
                          {invoice.invoice_number}
                        </Link>
                        {invoice.desktop_source_id && <div className="mt-1 font-sans font-normal text-slate-500">Desktop</div>}
                      </td>
                      <td className="p-4 text-xs text-slate-600 dark:text-slate-400">
                        {new Date(invoice.invoice_date).toLocaleDateString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    year: 'numeric',
                })}
                      </td>
                      <td className="p-4 font-semibold text-slate-900 dark:text-white">
                        {invoice.customers?.id ? (
                          <Link href={`/dashboard/customers/${invoice.customers.id}`} className="hover:text-primary hover:underline transition">
                            {invoice.customers.customer_name || 'Walk-in Customer'}
                          </Link>
                        ) : (
                          <div>{invoice.customers?.customer_name || 'Walk-in Customer'}</div>
                        )}
                        {invoice.customers?.phone_number && (<div className="text-xs font-normal text-slate-500 font-mono">
                            {invoice.customers.phone_number}
                          </div>)}
                      </td>
                      <td className="p-4 text-xs text-slate-600 dark:text-slate-400">
                        <span className="inline-flex px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 font-medium">
                          {invoice.itemCount} items
                        </span>
                      </td>
                      <td className="p-4 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {formatCurrency(grandTotal)}
                      </td>
                      <td className="p-4 text-right font-mono font-semibold text-emerald-600">
                        {formatCurrency(paid)}
                      </td>
                      <td className="p-4 text-right font-mono font-bold">
                        {balanceDue > 0 ? (<span className="text-rose-600 dark:text-rose-400 font-black">
                            {formatCurrency(balanceDue)}
                          </span>) : (<span className="text-slate-400 text-xs">₹0.00</span>)}
                      </td>
                      <td className="p-4 text-center">
                        {isPaid ? (<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                            <CheckCircle2 className="w-3 h-3"/>
                            Paid
                          </span>) : isPartial ? (<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                            <Clock className="w-3 h-3 text-amber-600"/>
                            Partial Due
                          </span>) : (<span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-100 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300 border border-rose-300 dark:border-rose-800">
                            <AlertTriangle className="w-3 h-3 text-rose-600"/>
                            Unpaid
                          </span>)}
                      </td>
                      <td className="p-4 pr-6 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {balanceDue > 0 && (<button type="button" onClick={() => handleOpenPayment(invoice)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition shadow-xs cursor-pointer">
                              <PlusCircle className="w-3.5 h-3.5"/>
                              <span>Collect</span>
                            </button>)}
                          <Link href={invoice.href} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 text-slate-700 dark:text-slate-300 transition" title="View invoice">
                            <Eye className="w-3.5 h-3.5 text-primary"/>
                            <span>View</span>
                          </Link>
                          <button type="button" onClick={() => setInvoiceToShare(invoice)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition cursor-pointer" title="Share invoice via WhatsApp or Email">
                            <Share2 className="w-3.5 h-3.5 text-emerald-600"/>
                            <span className="hidden sm:inline">Share</span>
                          </button>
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
        }} isLoading={loading} itemLabel="invoices"/>
      </div>

      {/* Payment Collection Modal */}
      <PaymentCollectionModal invoice={selectedInvoiceForPayment} isOpen={isPaymentModalOpen} onClose={() => {
            setIsPaymentModalOpen(false);
            setSelectedInvoiceForPayment(null);
        }} onPaymentSuccess={handlePaymentSuccess}/>

      {/* Share Modal (WhatsApp & Email) */}
      <ShareModal isOpen={!!invoiceToShare} onClose={() => setInvoiceToShare(null)} data={invoiceToShare
            ? {
                title: `Tax Invoice #${invoiceToShare.invoice_number || ''}`,
                documentType: 'invoice',
                documentNumber: invoiceToShare.invoice_number,
                recipientName: invoiceToShare.customers?.customer_name ||
                    invoiceToShare.customer?.customer_name ||
                    'Customer',
                recipientPhone: invoiceToShare.customers?.phone_number ||
                    invoiceToShare.customer?.phone_number ||
                    '',
                recipientEmail: invoiceToShare.customers?.email ||
                    invoiceToShare.customer?.email ||
                    '',
                grandTotal: parseFloat(invoiceToShare.total_grand_amount || 0),
                balanceDue: parseFloat(invoiceToShare.balance_due || 0),
                url: typeof window !== 'undefined'
                    ? `${window.location.origin}${invoiceToShare.href || `/dashboard/billing/${invoiceToShare.id}`}`
                    : undefined,
            }
            : null}/>
    </div>);
}
