import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUserContext, hasPermission } from '@/lib/auth'
import { supabaseService } from '@/lib/supabase'

const path='/dashboard/billing/desktop'
const pageSize=25
const currency=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'})
const money=paise=>currency.format(Number(paise)/100)
const uuid=/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
const summary='source_id,invoice_id,invoice_number,bill_date,customer_name,total_paise,paid_paise'

export default async function DesktopBills({searchParams}) {
    const context=await getCurrentUserContext()
    if (!context) redirect('/auth/login')
    if (!context.isOwner && !hasPermission(context.permissions,'billing')) redirect('/dashboard')
    const {q,p,invoice,source}=await searchParams
    const term=typeof q==='string' ? q.trim().slice(0,100) : ''
    const page=typeof p==='string' && /^\d{1,6}$/.test(p) ? Math.max(1,Number(p)) : 1
    const listing=n=>path+'?'+new URLSearchParams({q:term,p:String(n)})
    const table=fields=>supabaseService.from('desktop_synced_invoices').select(fields).eq('organization_id',context.organization_id)
    const showDetail=typeof invoice==='string' && typeof source==='string' && uuid.test(invoice) && uuid.test(source)
    let query=table(summary).order('bill_date',{ascending:false}).order('invoice_id').order('source_id')
    if (term) query=query.ilike('search_text','%'+term.replace(/[\\%_*]/g,'\\$&')+'%')
    const offset=(page-1)*pageSize
    const result=showDetail
        ? await table(summary+',invoice,payments').eq('invoice_id',invoice).eq('source_id',source).maybeSingle()
        : await query.range(offset,offset+pageSize)
    return (
        <section className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
          <Link href={showDetail ? listing(page) : '/dashboard/billing'} className="text-sm underline">
            {showDetail ? 'Back to desktop bills' : 'Back to website bills'}
          </Link>
          <h1 className="text-2xl font-semibold">{showDetail && result.data ? result.data.invoice_number : 'Desktop bills and payments'}</h1>
          {result.error ? <p role="alert">Desktop records are temporarily unavailable.</p> : showDetail
            ? result.data ? <BillDetails bill={result.data}/> : <p>Bill not found.</p>
            : <>
                <form className="flex max-w-lg gap-2">
                  <input name="q" type="search" aria-label="Search desktop bills" maxLength={100} defaultValue={term}
                    placeholder="Bill number, customer or phone" className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2"/>
                  <button className="rounded-md border px-4 py-2">Search</button>
                </form>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
                    <thead className="bg-muted"><tr>{['Bill','Date','Customer','Total','Paid','Due'].map(title=><th key={title} scope="col">{title}</th>)}</tr></thead>
                    <tbody>
                    {result.data.slice(0,pageSize).map(bill=>(
                      <tr className="border-t" key={bill.source_id+'/'+bill.invoice_id}>
                        <td><Link className="font-medium underline" href={listing(page)+'&source='+bill.source_id+'&invoice='+bill.invoice_id}>{bill.invoice_number}</Link></td>
                        <td>{bill.bill_date}</td><td>{bill.customer_name}</td><td>{money(bill.total_paise)}</td>
                        <td>{money(bill.paid_paise)}</td><td>{money(bill.total_paise-bill.paid_paise)}</td>
                      </tr>
                    ))}
                    {!result.data.length && <tr><td colSpan={6}>{term ? 'No matching desktop bills.' : 'No desktop bills have synced yet.'}</td></tr>}
                    </tbody>
                  </table>
                </div>
                <nav className="flex gap-4 text-sm" aria-label="Desktop bill pages">
                  {page>1 && <Link className="underline" href={listing(page-1)}>Previous</Link>}
                  {result.data.length>pageSize && <Link className="underline" href={listing(page+1)}>Next</Link>}
                </nav>
              </>}
        </section>
    )
}

function BillDetails({bill}) {
    const {invoice,payments}=bill
    return (
        <>
          <p>{[bill.customer_name,bill.bill_date,invoice.phone,invoice.gstin].filter(Boolean).join(' · ')}</p>
          {invoice.address && <p>{invoice.address}</p>}
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
              <thead className="bg-muted"><tr>{['Item','Serials','Qty','Rate','Discount','GST','Amount'].map(title=><th scope="col" key={title}>{title}</th>)}</tr></thead>
              <tbody>
                {(invoice.lines || []).map((line,index)=>(
                  <tr className="border-t" key={index}>
                    <td>{line.description}</td><td>{line.serials?.join(', ') || line.serial || '—'}</td><td>{line.quantity}</td>
                    <td>{money(line.price)}</td><td>{money(line.discount)}</td><td>{money(line.gst)}</td><td>{money(line.taxable+line.gst)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="font-medium">Total {money(bill.total_paise)} · Paid {money(bill.paid_paise)} · Due {money(bill.total_paise-bill.paid_paise)}</p>
          <h2 className="text-lg font-semibold">Payment history</h2>
          {payments.length ? <ul className="divide-y rounded-lg border">
            {payments.map(payment=><li className="p-3" key={payment.id}>{payment.date} · {payment.method} · {money(payment.amount)}</li>)}
          </ul> : <p>No itemized payments saved for this bill.</p>}
        </>
    )
}
