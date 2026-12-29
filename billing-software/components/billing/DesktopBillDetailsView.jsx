'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, PlusCircle, History, User, Printer, Share2, FileText, List } from 'lucide-react';
import { formatCurrency } from '@/lib/formatters';
import { printTaxInvoice } from '@/lib/invoicePrinter';
import { TaxInvoicePaperView } from '@/components/billing/TaxInvoicePaperView';
import { PaymentCollectionModal } from '@/components/billing/PaymentCollectionModal';
import { ShareModal } from '@/components/common/ShareModal';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const moneyPaise = (paise) => currency.format(Number(paise || 0) / 100);

export function DesktopBillDetailsView({ detail }) {
    const router = useRouter();
    const [invoiceRecord, setInvoiceRecord] = useState(detail.invoice_record);
    const [payments, setPayments] = useState(detail.merged_payments || []);
    const [showPaymentModal, setShowPaymentModal] = useState(false);
    const [showShareModal, setShowShareModal] = useState(false);
    const [viewMode, setViewMode] = useState('invoice');

    const { invoice } = detail;
    const balanceDue = Math.max(0, Number(invoiceRecord.balance_due || 0));
    const amountPaid = Number(invoiceRecord.amount_paid || 0);
    const grandTotal = Number(invoiceRecord.total_grand_amount || 0);
    const matchedCustomer = detail.matched_customer || (invoiceRecord.customers?.id ? invoiceRecord.customers : null);

    const printableInvoice = {
        id: detail.invoice_id,
        invoice_number: detail.invoice_number,
        invoice_date: invoice.issuedAt || (detail.bill_date ? `${detail.bill_date}T00:00:00` : new Date().toISOString()),
        tax_mode: invoice.taxMode || 'local',
        place_of_supply: invoice.supplyState || undefined,
        state_code: invoice.supplyCode || undefined,
        bill_reference: invoice.billReference || undefined,
        payment_method: invoice.method || 'Cash',
        total_grand_amount: grandTotal,
        amount_paid: amountPaid,
        balance_due: balanceDue,
        customer: {
            customer_name: matchedCustomer?.customer_name || detail.customer_name || 'Walk-in customer',
            phone_number: matchedCustomer?.phone_number || invoice.phone || '',
            alt_phone_number: matchedCustomer?.alt_phone_number || invoice.altPhone || '',
            email: matchedCustomer?.email || invoice.email || '',
            address: matchedCustomer?.address || invoice.address || 'Vijayawada',
            gstin: matchedCustomer?.gstin || invoice.gstin || '',
        },
        items: (invoice.lines || []).map((line) => ({
            product_id: line.productId || undefined,
            name: [line.description, line.warranty && `${line.warranty.provider} warranty · ${line.warranty.months} mo`].filter(Boolean).join(' · '),
            sku: line.sku || '',
            hsn_code: line.hsn || undefined,
            serial_number: line.serials?.join(', ') || line.serial || '',
            quantity: Number(line.quantity || 1),
            unit_price: Number(line.price || 0) / 100,
            discount: Number(line.discount || 0) / 100,
            gst_rate_snapshot: Number(line.rate || 0) / 100,
            cgst_snapshot: line.cgst === undefined ? undefined : Number(line.cgst) / 100,
            sgst_snapshot: line.sgst === undefined ? undefined : Number(line.sgst) / 100,
            igst_snapshot: line.igst === undefined ? undefined : Number(line.igst) / 100,
        })),
    };

    return (
        <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 text-sm text-slate-600 dark:text-slate-300">
                    <p>
                        {matchedCustomer?.id ? (
                            <Link href={`/dashboard/customers/${matchedCustomer.id}`} className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
                                <User className="w-3.5 h-3.5" />
                                <span>{matchedCustomer.customer_name}</span>
                            </Link>
                        ) : (
                            <span className="font-semibold text-slate-900 dark:text-white">{detail.customer_name}</span>
                        )}
                        {' · '}
                        {[detail.bill_date, invoice.phone, invoice.gstin].filter(Boolean).join(' · ')}
                    </p>
                    {invoice.address && <p className="text-xs text-slate-500">{invoice.address}</p>}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold">
                        <button
                            type="button"
                            onClick={() => setViewMode('invoice')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition cursor-pointer ${viewMode === 'invoice' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}
                        >
                            <FileText className="w-3.5 h-3.5" />
                            <span>Tax Invoice</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode('summary')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition cursor-pointer ${viewMode === 'summary' ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs font-bold' : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'}`}
                        >
                            <List className="w-3.5 h-3.5" />
                            <span>Payments ({payments.length})</span>
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={() => setShowShareModal(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
                    >
                        <Share2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Share</span>
                    </button>

                    <button
                        type="button"
                        onClick={() => printTaxInvoice(printableInvoice)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-primary hover:bg-primary/90 text-white transition shadow-xs cursor-pointer"
                    >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Print Invoice</span>
                    </button>

                    {balanceDue > 0 ? (
                        <button
                            type="button"
                            onClick={() => setShowPaymentModal(true)}
                            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition shadow-xs cursor-pointer"
                        >
                            <PlusCircle className="w-4 h-4" />
                            <span>Collect Due ({formatCurrency(balanceDue)})</span>
                        </button>
                    ) : (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Settled</span>
                        </span>
                    )}
                </div>
            </div>

            {viewMode === 'invoice' ? (
                <div className="overflow-x-auto rounded-xl border border-slate-300 dark:border-slate-700 bg-white">
                    <TaxInvoicePaperView invoice={printableInvoice} />
                </div>
            ) : (
                <>
                    <div className="overflow-x-auto rounded-lg border">
                        <table className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
                            <thead className="bg-muted">
                                <tr>
                                    {['Item', 'Serials', 'Qty', 'Rate', 'Discount', 'GST', 'Amount'].map((title) => (
                                        <th scope="col" key={title}>{title}</th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {(invoice.lines || []).map((line, index) => (
                                    <tr className="border-t" key={index}>
                                        <td>{line.description}</td>
                                        <td>{line.serials?.join(', ') || line.serial || '—'}</td>
                                        <td>{line.quantity}</td>
                                        <td>{moneyPaise(line.price)}</td>
                                        <td>{moneyPaise(line.discount)}</td>
                                        <td>{moneyPaise(line.gst)}</td>
                                        <td>{moneyPaise(Number(line.taxable || 0) + Number(line.gst || 0))}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <p className="font-medium font-mono text-sm">
                        Total {formatCurrency(grandTotal)} · Paid {formatCurrency(amountPaid)} · Due{' '}
                        <span className={balanceDue > 0 ? 'text-rose-600 font-bold' : 'text-emerald-600'}>
                            {formatCurrency(balanceDue)}
                        </span>
                    </p>

                    <div className="space-y-3">
                        <div className="flex items-center gap-2">
                            <History className="w-4 h-4 text-primary" />
                            <h2 className="text-lg font-semibold">Payment history ({payments.length})</h2>
                        </div>
                        {payments.length ? (
                            <ul className="divide-y rounded-lg border">
                                {payments.map((payment) => (
                                    <li className="p-3 flex items-center justify-between text-sm" key={payment.id}>
                                        <div>
                                            <span className="font-medium">{String(payment.payment_date || '').slice(0, 10)}</span>
                                            {' · '}
                                            <span>{payment.payment_method}</span>
                                            {payment.transaction_ref && payment.transaction_ref !== 'Desktop' && (
                                                <span className="text-xs text-slate-500 ml-2 font-mono">{payment.transaction_ref}</span>
                                            )}
                                            <span className="ml-2 text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                                {payment.source === 'website' ? 'Website' : 'Desktop'}
                                            </span>
                                        </div>
                                        <span className="font-mono font-bold text-emerald-600">{formatCurrency(payment.amount)}</span>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <p className="text-sm text-slate-500">No itemized payments saved for this bill yet.</p>
                        )}
                    </div>
                </>
            )}

            <ShareModal
                isOpen={showShareModal}
                onClose={() => setShowShareModal(false)}
                data={{
                    title: `Tax Invoice #${detail.invoice_number}`,
                    documentType: 'invoice',
                    documentNumber: detail.invoice_number,
                    recipientName: printableInvoice.customer.customer_name,
                    recipientPhone: printableInvoice.customer.phone_number,
                    recipientEmail: printableInvoice.customer.email,
                    grandTotal,
                    balanceDue,
                    url: typeof window !== 'undefined' ? window.location.href : undefined,
                }}
            />

            <PaymentCollectionModal
                invoice={invoiceRecord}
                isOpen={showPaymentModal}
                onClose={() => setShowPaymentModal(false)}
                onPaymentSuccess={(updated, receipt) => {
                    setInvoiceRecord(updated);
                    if (receipt?.payments) setPayments(receipt.payments);
                    router.refresh();
                }}
            />
        </div>
    );
}

