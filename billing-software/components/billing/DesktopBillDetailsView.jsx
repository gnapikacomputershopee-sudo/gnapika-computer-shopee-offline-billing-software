'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CheckCircle2, PlusCircle, History, User } from 'lucide-react';
import { formatCurrency } from '@/lib/formatters';
import { PaymentCollectionModal } from '@/components/billing/PaymentCollectionModal';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const moneyPaise = (paise) => currency.format(Number(paise || 0) / 100);

export function DesktopBillDetailsView({ detail }) {
    const router = useRouter();
    const [invoiceRecord, setInvoiceRecord] = useState(detail.invoice_record);
    const [payments, setPayments] = useState(detail.merged_payments || []);
    const [showPaymentModal, setShowPaymentModal] = useState(false);

    const { invoice } = detail;
    const balanceDue = Math.max(0, Number(invoiceRecord.balance_due || 0));
    const amountPaid = Number(invoiceRecord.amount_paid || 0);
    const grandTotal = Number(invoiceRecord.total_grand_amount || 0);
    const matchedCustomer = detail.matched_customer || (invoiceRecord.customers?.id ? invoiceRecord.customers : null);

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
                        <span>Settled in Full</span>
                    </span>
                )}
            </div>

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
