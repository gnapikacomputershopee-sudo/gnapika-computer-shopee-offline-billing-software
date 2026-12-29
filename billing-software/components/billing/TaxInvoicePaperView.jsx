'use client';
import React from 'react';
import { SHOP_DETAILS, invoiceAmountInWords } from '@/lib/formatters';
import { GNAPIKA_LOGO_BASE64, GNAPIKA_WATERMARK_BASE64 } from '@/lib/brandAssets';

function resolveItemHsn(it, snapshotItems, index) {
    const direct = it?.hsn_code || it?.hsn_sac || it?.hsn;
    if (typeof direct === 'string' && direct.trim()) return direct.trim();
    const fromCatalog = it?.products?.catalog_details?.hsn;
    if (typeof fromCatalog === 'string' && fromCatalog.trim()) return fromCatalog.trim();
    const snapMatch = (snapshotItems || []).find(
        (s) => s && ((it?.product_id && s.product_id === it.product_id) || (it?.products?.sku && s.sku === it.products.sku)),
    ) || snapshotItems?.[index];
    const fromSnap = snapMatch?.hsn_code || snapMatch?.hsn_sac || snapMatch?.hsn;
    if (typeof fromSnap === 'string' && fromSnap.trim()) return fromSnap.trim();
    const desc = it?.products?.description || it?.description || '';
    const descMatch = typeof desc === 'string' ? desc.match(/HSN:\s*(\d{4,8})/i) : null;
    if (descMatch?.[1]) return descMatch[1];
    const sku = it?.sku || it?.products?.sku || '';
    if (/^\d{4,8}$/.test(sku)) return sku;
    return '84716040';
}

export function TaxInvoicePaperView({ invoice }) {
    if (!invoice)
        return null;
    const integratedTax = invoice.tax_mode === 'igst';
    const grandTotal = parseFloat(invoice.total_grand_amount || invoice.grand_total || 0);
    const snapshotItems = invoice.invoice_snapshot?.items || [];
    const items = invoice.invoice_items && invoice.invoice_items.length > 0
        ? invoice.invoice_items
        : (invoice.items || snapshotItems);
    const serviceCharge = parseFloat(invoice.service_charge !== undefined
        ? invoice.service_charge
        : (invoice.invoice_snapshot?.service_charge || 0)) || 0;
    const serviceChargeDesc = invoice.service_charge_description
        || invoice.invoice_snapshot?.service_charge_description
        || 'Service / Labor Charge';
    const serviceTaxable = serviceCharge;
    const serviceCgst = integratedTax ? 0 : Math.round(serviceTaxable * 0.09 * 100) / 100;
    const serviceSgst = serviceCgst;
    const serviceIgst = integratedTax ? Math.round(serviceTaxable * 0.18 * 100) / 100 : 0;
    const serviceGst = Math.round((serviceCgst + serviceSgst + serviceIgst) * 100) / 100;
    const serviceTotal = Math.round((serviceTaxable + serviceGst) * 100) / 100;
    const customerName = invoice.customer?.customer_name || invoice.customers?.customer_name || invoice.invoice_snapshot?.customer?.customer_name || 'Counter Customer / Walk-in';
    const customerPhone = invoice.customer?.phone_number || invoice.customers?.phone_number || invoice.invoice_snapshot?.customer?.phone_number || '-';
    const customerAddress = invoice.customer?.address || invoice.customers?.address || invoice.invoice_snapshot?.customer?.address || 'Vijayawada';
    const customerGstin = invoice.customer?.gstin || invoice.customers?.gstin || invoice.invoice_snapshot?.customer?.gstin || 'NA';
    const invoiceNumber = invoice.invoice_number || 'INV-000000';
    const paymentMethod = invoice.payment_method || 'Cash';
    const invoiceDateObj = invoice.invoice_date ? new Date(invoice.invoice_date) : new Date();
    const dateStr = invoiceDateObj.toLocaleDateString('en-IN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    });
    const timeStr = invoiceDateObj.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
    });
    const amountPaid = parseFloat(invoice.amount_paid !== undefined
        ? invoice.amount_paid
        : (invoice.invoice_snapshot?.amount_paid !== undefined ? invoice.invoice_snapshot.amount_paid : grandTotal)) || 0;
    const balanceDue = parseFloat(invoice.balance_due !== undefined
        ? invoice.balance_due
        : (invoice.invoice_snapshot?.balance_due !== undefined ? invoice.invoice_snapshot.balance_due : Math.max(0, grandTotal - amountPaid))) || 0;

    // Accumulate totals & HSN/SAC summary
    let totalQty = 0;
    let totalGross = 0;
    let totalDisc = 0;
    let totalTaxable = 0;
    let totalCgstVal = 0;
    let totalSgstVal = 0;
    let totalIgstVal = 0;
    let totalLineAmount = 0;
    const hsnMap = new Map();
    const trackTax = (hsn, rate, qty, taxable, cgst, sgst, igst) => {
        const key = `${hsn}|${rate}`;
        if (!hsnMap.has(key)) {
            hsnMap.set(key, { hsn, rate, qty: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0 });
        }
        const entry = hsnMap.get(key);
        entry.qty += qty;
        entry.taxable += taxable;
        entry.cgst += cgst;
        entry.sgst += sgst;
        entry.igst += igst;
        entry.totalTax += cgst + sgst + igst;
    };

function normalizeText(value) {
    return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function consolidateInvoiceItems(items, snapshotItems, integratedTax) {
    const groups = new Map();
    for (let index = 0; index < items.length; index++) {
        const it = items[index] || {};
        const name = it.name || it.products?.name || 'Computer Hardware / Peripherals';
        const sku = it.sku || it.products?.sku || '';
        const serial = String(it.serial_number || it.barcode_value || it.serial || '').trim();
        const hsn = resolveItemHsn(it, snapshotItems, index);
        const qty = parseFloat(it.quantity) || 1;
        const rate = parseFloat(it.unit_price || it.unit_price_snapshot || 0);
        const discount = parseFloat(it.discount_applied || it.discount || 0);
        const gstRate = parseFloat(it.gstRate ?? it.gst_rate_snapshot ?? it.gst_rate ?? 18);
        const localRate = integratedTax ? 0 : gstRate / 2;
        const gross = rate * qty;
        const taxable = Math.max(0, gross - discount);
        const rowCgst = it.cgst_snapshot != null ? parseFloat(it.cgst_snapshot) : Math.round(taxable * (localRate / 100) * 100) / 100;
        const rowSgst = it.sgst_snapshot != null ? parseFloat(it.sgst_snapshot) : rowCgst;
        const rowIgst = it.igst_snapshot != null ? parseFloat(it.igst_snapshot) : (integratedTax ? Math.round(taxable * gstRate) / 100 : 0);
        const identity = it.product_id || sku || normalizeText(name);
        const key = `${identity}|${hsn}|${rate.toFixed(4)}|${gstRate}`;
        if (!groups.has(key)) {
            groups.set(key, {
                name,
                sku,
                hsn,
                rate,
                gstRate,
                localRate,
                qty: 0,
                gross: 0,
                discount: 0,
                taxable: 0,
                cgstVal: 0,
                sgstVal: 0,
                igstVal: 0,
                serials: [],
                serialSeen: new Set(),
            });
        }
        const entry = groups.get(key);
        entry.qty += qty;
        entry.gross += gross;
        entry.discount += discount;
        entry.taxable += taxable;
        entry.cgstVal += rowCgst;
        entry.sgstVal += rowSgst;
        entry.igstVal += rowIgst;
        if (serial) {
            for (const part of serial.split(',')) {
                const trimmed = part.trim();
                const lower = trimmed.toLowerCase();
                if (trimmed && !entry.serialSeen.has(lower)) {
                    entry.serialSeen.add(lower);
                    entry.serials.push(trimmed);
                }
            }
        }
    }
    return Array.from(groups.values()).map((entry, idx) => ({
        index: idx + 1,
        name: entry.name,
        sku: entry.sku,
        serial: entry.serials.join(', '),
        hsn: entry.hsn,
        qty: entry.qty,
        rate: entry.rate,
        gross: Math.round(entry.gross * 100) / 100,
        discount: Math.round(entry.discount * 100) / 100,
        taxable: Math.round(entry.taxable * 100) / 100,
        gstRate: entry.gstRate,
        localRate: entry.localRate,
        cgstVal: Math.round(entry.cgstVal * 100) / 100,
        sgstVal: Math.round(entry.sgstVal * 100) / 100,
        igstVal: Math.round(entry.igstVal * 100) / 100,
        lineTotal: Math.round((entry.taxable + entry.cgstVal + entry.sgstVal + entry.igstVal) * 100) / 100,
    }));
}

    const renderedItems = consolidateInvoiceItems(items, snapshotItems, integratedTax);
    for (const it of renderedItems) {
        totalQty += it.qty;
        totalGross += it.gross;
        totalDisc += it.discount;
        totalTaxable += it.taxable;
        totalCgstVal += it.cgstVal;
        totalSgstVal += it.sgstVal;
        totalIgstVal += it.igstVal;
        totalLineAmount += it.lineTotal;
        trackTax(it.hsn, it.gstRate, it.qty, it.taxable, it.cgstVal, it.sgstVal, it.igstVal);
    }

    if (serviceCharge > 0) {
        const sHsn = '998713';
        totalQty += 1;
        totalGross += serviceTaxable;
        totalTaxable += serviceTaxable;
        totalCgstVal += serviceCgst;
        totalSgstVal += serviceSgst;
        totalIgstVal += serviceIgst;
        totalLineAmount += serviceTotal;
        trackTax(sHsn, 18, 1, serviceTaxable, serviceCgst, serviceSgst, serviceIgst);
    }

    const totalTaxAll = Math.round((totalCgstVal + totalSgstVal + totalIgstVal) * 100) / 100;
    const lineTotal = Math.round(totalLineAmount * 100) / 100;
    const calculatedGrandTotal = invoice.total_grand_amount != null || invoice.grand_total != null ? grandTotal : lineTotal;
    const roundOff = Math.round((calculatedGrandTotal - lineTotal) * 100) / 100;
    const hsnRows = Array.from(hsnMap.values());

    return (<div className="relative bg-white text-black p-5 sm:p-7 border border-black shadow-lg w-full min-h-[1120px] font-sans text-xs leading-snug select-text overflow-hidden flex flex-col justify-between">
      {/* Background Watermark Logo */}
      <img src={GNAPIKA_WATERMARK_BASE64} alt="Watermark" className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-3/4 max-w-[680px] opacity-[0.1] z-0 select-none"/>

      <div className="relative z-10 flex flex-col flex-1 gap-3.5">
        {/* Header Box */}
        <div className="border border-black p-3 sm:p-4 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="shrink-0 w-72 sm:w-96 max-w-[50%]">
            <img src={GNAPIKA_LOGO_BASE64} alt="Gnapika Computer Shopee" className="w-full h-auto max-h-24 object-contain block"/>
          </div>
          <div className="text-left text-[11px] leading-relaxed text-black">
            <div className="font-bold text-xs">{SHOP_DETAILS.name}</div>
            <div>D.No. 38-1-7, Opposite Indira Towers, American Hospital Road, MG Road</div>
            <div>(near P.W.D Grounds / Rythu Bazar), Vijayawada</div>
            <div className="mt-1">Email: {SHOP_DETAILS.email}</div>
            <div>Phone No: &nbsp;{SHOP_DETAILS.phone}</div>
            <div className="font-semibold">GSTIN : &nbsp; {SHOP_DETAILS.gstin}</div>
          </div>
        </div>

        {/* Tax Invoice Banner Title */}
        <div className="text-center font-black text-base uppercase tracking-widest py-1 border-y border-black">
          Tax Invoice
        </div>

        {/* 3-Column Party & Invoice Details Box */}
        <div className="border border-black">
          <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-black text-[11px]">
            {/* Column 1: Bill To Party */}
            <div className="md:col-span-4 p-3">
              <div className="font-bold underline mb-1 text-xs">Bill To Party:</div>
              <div className="font-bold text-sm text-black">{customerName}</div>
              <div className="mt-0.5">{customerAddress}</div>
              {customerPhone !== '-' && <div className="font-mono mt-0.5">Ph: {customerPhone}</div>}
              {customerGstin !== 'NA' && <div className="font-mono mt-0.5">GSTIN: {customerGstin}</div>}
            </div>

            {/* Column 2: Ship To Party */}
            <div className="md:col-span-4 p-3">
              <div className="font-bold underline mb-1 text-xs">Ship To Party:</div>
              <div className="font-bold text-sm text-black">{customerName}</div>
              <div className="mt-0.5">{customerAddress}</div>
              {customerPhone !== '-' && <div className="font-mono mt-0.5">Ph: {customerPhone}</div>}
            </div>

            {/* Column 3: Invoice Info */}
            <div className="md:col-span-4 p-3 space-y-1.5">
              <div className="flex justify-between">
                <span className="text-gray-700">Invoice No:</span>
                <span className="font-mono font-bold text-xs">{invoiceNumber}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-700">Date :</span>
                <span className="font-mono font-bold">{dateStr}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-700">Time :</span>
                <span className="font-mono font-semibold">{timeStr}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-700">Payment Mode :</span>
                <span className="font-semibold">{paymentMethod}</span>
              </div>
            </div>
          </div>

          {/* ACK / IRN Sub-Row */}
          <div className="border-t border-black px-3 py-1.5 flex justify-between text-[10px] bg-transparent">
            <span>ACK No : </span>
            <span>Ack Dt : </span>
            <span>IRN No : </span>
          </div>
        </div>

        {/* Items Table */}
        <div className="overflow-x-auto flex-1">
          <table className="w-full border-collapse border border-black text-[10.5px]">
            <thead>
              <tr className="bg-gray-50 font-bold text-center border-b border-black text-[10px] leading-tight">
                <th className="border border-black p-1.5 w-8">S.<br />No</th>
                <th className="border border-black p-1.5 text-left">Desc of Goods / Product Name</th>
                <th className="border border-black p-1.5 w-20">HSN/SAC</th>
                <th className="border border-black p-1.5 w-12">QTY</th>
                <th className="border border-black p-1.5 w-16 text-right">Rate</th>
                <th className="border border-black p-1.5 w-16 text-right">Gross</th>
                <th className="border border-black p-1.5 w-12 text-right">Disc</th>
                <th className="border border-black p-1.5 w-16 text-right">Taxable<br />Value</th>
                <th className="border border-black p-1.5 w-10">CGST<br />%</th>
                <th className="border border-black p-1.5 w-14 text-right">CGST<br />Amt</th>
                <th className="border border-black p-1.5 w-10">SGST<br />%</th>
                <th className="border border-black p-1.5 w-14 text-right">SGST<br />Amt</th>
                <th className="border border-black p-1.5 w-14 text-right">IGST<br />Amt</th>
                <th className="border border-black p-1.5 w-20 text-right">Total<br />Amount</th>
              </tr>
            </thead>
            <tbody>
              {renderedItems.map((it) => (<tr key={it.index} className="border-b border-black">
                  <td className="border border-black p-1.5 text-center font-mono">{it.index}</td>
                  <td className="border border-black p-1.5">
                    <div className="font-bold text-black text-[11px]">{it.name}</div>
                    {it.serial && (<div className="text-[9.5px] text-gray-700 font-mono">S.NO: {it.serial}</div>)}
                    {it.sku && it.sku !== it.hsn && (<div className="text-[9px] text-gray-500 font-mono">SKU: {it.sku}</div>)}
                  </td>
                  <td className="border border-black p-1.5 text-center font-mono font-semibold">{it.hsn}</td>
                  <td className="border border-black p-1.5 text-center font-mono font-bold">{it.qty.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{it.rate.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{it.gross.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{it.discount.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{it.taxable.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-center font-mono">{it.localRate.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{it.cgstVal.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-center font-mono">{it.localRate.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{it.sgstVal.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{it.igstVal.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono font-bold text-black">{it.lineTotal.toFixed(2)}</td>
                </tr>))}

              {/* Service Charge Row */}
              {serviceCharge > 0 && (<tr className="border-b border-black bg-transparent">
                  <td className="border border-black p-1.5 text-center font-mono">{renderedItems.length + 1}</td>
                  <td className="border border-black p-1.5">
                    <div className="font-bold text-amber-900 text-[11px]">{serviceChargeDesc}</div>
                    <div className="text-[9.5px] text-gray-500 font-mono">SAC: 998713 (Labor / Service)</div>
                  </td>
                  <td className="border border-black p-1.5 text-center font-mono font-semibold">998713</td>
                  <td className="border border-black p-1.5 text-center font-mono font-bold">1.00</td>
                  <td className="border border-black p-1.5 text-right font-mono">{serviceCharge.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{serviceCharge.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">0.00</td>
                  <td className="border border-black p-1.5 text-right font-mono">{serviceTaxable.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-center font-mono">{integratedTax ? '0.00' : '9.00'}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{serviceCgst.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-center font-mono">{integratedTax ? '0.00' : '9.00'}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{serviceSgst.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono">{serviceIgst.toFixed(2)}</td>
                  <td className="border border-black p-1.5 text-right font-mono font-bold text-amber-900">{serviceTotal.toFixed(2)}</td>
                </tr>)}

              {/* Totals Row */}
              <tr className="bg-gray-50 font-bold border-t border-black">
                <td colSpan={3} className="border border-black p-1.5 text-center">Total</td>
                <td className="border border-black p-1.5 text-center font-mono">{totalQty.toFixed(2)}</td>
                <td className="border border-black p-1.5"></td>
                <td className="border border-black p-1.5 text-right font-mono">{totalGross.toFixed(2)}</td>
                <td className="border border-black p-1.5 text-right font-mono">{totalDisc.toFixed(2)}</td>
                <td className="border border-black p-1.5 text-right font-mono">{totalTaxable.toFixed(2)}</td>
                <td className="border border-black p-1.5"></td>
                <td className="border border-black p-1.5 text-right font-mono">{totalCgstVal.toFixed(2)}</td>
                <td className="border border-black p-1.5"></td>
                <td className="border border-black p-1.5 text-right font-mono">{totalSgstVal.toFixed(2)}</td>
                <td className="border border-black p-1.5 text-right font-mono">{totalIgstVal.toFixed(2)}</td>
                <td className="border border-black p-1.5 text-right font-mono text-xs font-black">{totalLineAmount.toFixed(2)}</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Summary & Totals Box */}
        <div className="border border-black grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-black">
          <div className="md:col-span-7 p-3 flex flex-col justify-between gap-2.5">
            <div>
              <div className="text-[11px]">
                <span className="font-bold">Invoice Value in Words :</span>{' '}
                <span className="font-bold italic text-black">₹ {invoiceAmountInWords(calculatedGrandTotal)}</span>
              </div>
              <div className="text-[10.5px] mt-1.5">
                <span className="font-bold">Reverse Charge For this Invoice :</span> NA
              </div>
            </div>

            <div className="border border-gray-500 p-2 text-[9.5px] bg-transparent leading-snug">
              <div className="font-bold text-black">
                21 Days PDC from the date of billing / All payments should be in the name of GNAPIKA COMPUTER SHOPEE ONLY
              </div>
              <div className="text-gray-600 italic">
                (Your Total Outstanding includes Post Dated Cheques)
              </div>
            </div>
          </div>

          <div className="md:col-span-5 p-3 text-[11px] space-y-1">
            <div className="flex justify-between">
              <span className="text-gray-700">Taxable Amount :</span>
              <span className="font-mono font-semibold">₹ {totalTaxable.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-700">CGST Value :</span>
              <span className="font-mono">₹ {totalCgstVal.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-700">SGST Value :</span>
              <span className="font-mono">₹ {totalSgstVal.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-700">IGST Value :</span>
              <span className="font-mono">₹ {totalIgstVal.toFixed(2)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-700">Round off :</span>
              <span className="font-mono text-gray-700">₹ {roundOff >= 0 ? '+' : ''}{roundOff.toFixed(2)}</span>
            </div>
            <div className="flex justify-between pt-1.5 border-t border-black text-sm font-black text-black">
              <span>Invoice Value :</span>
              <span className="font-mono">₹ {calculatedGrandTotal.toFixed(2)}</span>
            </div>

            {amountPaid > 0 && (<div className="flex justify-between text-[10.5px] text-emerald-800 font-semibold pt-0.5">
                <span>Payment Recd ({paymentMethod}) :</span>
                <span className="font-mono font-bold">₹ {amountPaid.toFixed(2)}</span>
              </div>)}
            {balanceDue > 0 ? (<div className="flex justify-between text-[11px] text-rose-800 font-black p-1.5 border border-rose-400 rounded mt-1">
                <span>Balance Due :</span>
                <span className="font-mono">₹ {balanceDue.toFixed(2)}</span>
              </div>) : (<div className="flex justify-between text-[10.5px] text-emerald-800 font-bold pt-0.5">
                <span>Settlement Status :</span>
                <span>Fully Paid</span>
              </div>)}
          </div>
        </div>

        {/* HSN / SAC Summary (GST Tax Breakup) */}
        <div className="border border-black">
          <div className="font-bold text-[10.5px] px-3 py-1 bg-gray-50 border-b border-black uppercase tracking-wide">
            HSN / SAC Summary (GST Tax Breakup)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[10.5px]">
              <thead>
                <tr className="bg-transparent border-b border-black font-bold text-center text-[10px]">
                  <th rowSpan={2} className="border-r border-black p-1.5 w-[18%]">HSN / SAC</th>
                  <th rowSpan={2} className="border-r border-black p-1.5 w-[9%]">Qty</th>
                  <th rowSpan={2} className="border-r border-black p-1.5 w-[16%] text-right">Taxable Value</th>
                  <th colSpan={2} className="border-r border-black p-1">CGST</th>
                  <th colSpan={2} className="border-r border-black p-1">SGST</th>
                  <th colSpan={2} className="border-r border-black p-1">IGST</th>
                  <th rowSpan={2} className="p-1.5 w-[13%] text-right">Total Tax</th>
                </tr>
                <tr className="bg-transparent border-b border-black font-bold text-center text-[9.5px]">
                  <th className="border-r border-black p-1">Rate %</th>
                  <th className="border-r border-black p-1 text-right">Amount</th>
                  <th className="border-r border-black p-1">Rate %</th>
                  <th className="border-r border-black p-1 text-right">Amount</th>
                  <th className="border-r border-black p-1">Rate %</th>
                  <th className="border-r border-black p-1 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {hsnRows.map((val) => {
                    const localRate = integratedTax ? 0 : val.rate / 2;
                    const igstRate = integratedTax ? val.rate : 0;
                    return (<tr key={`${val.hsn}|${val.rate}`} className="border-b border-black">
                      <td className="border-r border-black p-1.5 font-mono font-semibold text-center">{val.hsn}</td>
                      <td className="border-r border-black p-1.5 text-center font-mono">{val.qty.toFixed(2)}</td>
                      <td className="border-r border-black p-1.5 text-right font-mono">{val.taxable.toFixed(2)}</td>
                      <td className="border-r border-black p-1.5 text-center font-mono">{localRate.toFixed(2)}</td>
                      <td className="border-r border-black p-1.5 text-right font-mono">{val.cgst.toFixed(2)}</td>
                      <td className="border-r border-black p-1.5 text-center font-mono">{localRate.toFixed(2)}</td>
                      <td className="border-r border-black p-1.5 text-right font-mono">{val.sgst.toFixed(2)}</td>
                      <td className="border-r border-black p-1.5 text-center font-mono">{igstRate.toFixed(2)}</td>
                      <td className="border-r border-black p-1.5 text-right font-mono">{val.igst.toFixed(2)}</td>
                      <td className="p-1.5 text-right font-mono font-semibold">{val.totalTax.toFixed(2)}</td>
                    </tr>);
                })}
                <tr className="bg-gray-50 font-bold border-t border-black">
                  <td className="border-r border-black p-1.5 text-center">Total</td>
                  <td className="border-r border-black p-1.5 text-center font-mono">{totalQty.toFixed(2)}</td>
                  <td className="border-r border-black p-1.5 text-right font-mono">{totalTaxable.toFixed(2)}</td>
                  <td className="border-r border-black p-1.5"></td>
                  <td className="border-r border-black p-1.5 text-right font-mono">{totalCgstVal.toFixed(2)}</td>
                  <td className="border-r border-black p-1.5"></td>
                  <td className="border-r border-black p-1.5 text-right font-mono">{totalSgstVal.toFixed(2)}</td>
                  <td className="border-r border-black p-1.5"></td>
                  <td className="border-r border-black p-1.5 text-right font-mono">{totalIgstVal.toFixed(2)}</td>
                  <td className="p-1.5 text-right font-mono">{totalTaxAll.toFixed(2)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Footer Box: Terms & Signature (Pinned to Bottom of Page) */}
      <div className="relative z-10 border border-black p-3 mt-3.5 space-y-2">
        <div className="flex justify-between text-[10px]">
          <span>Time: <strong>{timeStr}</strong></span>
          <span>Prepared By: <strong>{SHOP_DETAILS.name}</strong></span>
        </div>

        <div className="flex justify-between items-end gap-4 pt-1">
          <div className="w-2/3">
            <div className="font-bold underline text-[10.5px] mb-1">Terms &amp; Conditions:</div>
            <ol className="list-decimal pl-4 text-[9.5px] leading-snug space-y-0.5 text-gray-800">
              <li>No warranty for burns or physical damage.</li>
              <li>Goods once sold will not be taken back.</li>
              <li>Interest will be charged @ 24% p.a. if payment is not made on or before due date. Subject to Vijayawada Jurisdiction.</li>
              <li>Eleven months warranty as per manufacturers.</li>
            </ol>
          </div>

          <div className="w-1/3 text-right">
            <div className="text-[10.5px] font-bold">For {SHOP_DETAILS.name}</div>
            <div className="h-12"></div>
            <div className="text-[10.5px] font-bold border-t border-black inline-block pt-1 min-w-[160px] text-center">
              Authorized Signatory
            </div>
          </div>
        </div>
      </div>
    </div>);
}
