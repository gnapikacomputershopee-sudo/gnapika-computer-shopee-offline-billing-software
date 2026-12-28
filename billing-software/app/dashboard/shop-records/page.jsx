import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUserContext } from '@/lib/auth'
import { supabaseService } from '@/lib/supabase'
import business from '@/packages/business-core/business-records.cjs'

const path='/dashboard/shop-records'
const {groups,labels,recordTitle,recordFields}=business
const pageSize=30
const nativeLinks={
    invoices:'/dashboard/billing',
    customers:'/dashboard/customers',
    purchase_receipts:'/dashboard/purchases',
    service_jobs:'/dashboard/services',
    quotations:'/dashboard/quotations',
}

function listUrl(group,term,page) {
    return path+'?'+new URLSearchParams({group,q:term,p:String(page)})
}

export default async function ShopRecords({searchParams}) {
    const context=await getCurrentUserContext()
    if (!context) redirect('/auth/login')
    if (!context.isOwner) redirect('/dashboard')
    const {group,q,p,source,kind,key}=await searchParams
    const selected=typeof group==='string' && Object.hasOwn(groups,group) ? group : ''
    const term=typeof q==='string' ? q.trim().slice(0,120) : ''
    const page=typeof p==='string' && /^\d{1,5}$/.test(p) ? Math.max(1,Number(p)) : 1
    const selection=typeof kind==='string' && Object.hasOwn(labels,kind) &&
        typeof source==='string' && (source==='website' || /^[a-f\d-]{36}$/i.test(source)) &&
        typeof key==='string' && key.length>0 && key.length<=240
    const offset=(page-1)*pageSize
    let query=supabaseService.from('shop_business_records').select('source,source_label,kind,record_key,updated_at,record')
        .eq('organization_id',context.organization_id).not('record','is',null)
    if (selection) query=query.eq('source',source).eq('kind',kind).eq('record_key',key)
    else {
        if (selected) query=query.eq('record_group',selected)
        if (term) query=query.ilike('search_text','%'+term.replace(/[\\%_*]/g,'\\$&')+'%')
        query=query.order('revision',{ascending:false}).range(offset,offset+pageSize)
    }
    const {data,error}=await query
    const url=n=>listUrl(selected,term,n)
    return (
        <section className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
          {selection && <Link href={url(page)} className="text-sm underline">Back to shop records</Link>}
          <h1 className="text-2xl font-semibold">{selection && data?.[0] ? recordTitle(kind,data[0].record) : 'Shop records'}</h1>
          {error ? <p role="alert">Shop records are temporarily unavailable.</p> : selection
            ? data[0] ? <Details row={data[0]}/> : <p>Record not found.</p>
            : <>
                <form className="flex flex-wrap gap-2">
                  <select name="group" aria-label="Record type" defaultValue={selected} className="rounded-md border bg-background px-3 py-2">
                    <option value="">All records</option>
                    {Object.entries(groups).map(([value,[label]])=><option key={value} value={value}>{label}</option>)}
                  </select>
                  <input name="q" type="search" aria-label="Search records" maxLength={120} defaultValue={term}
                    placeholder="Name, number or details" className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2"/>
                  <button className="rounded-md border px-4 py-2">Search</button>
                </form>
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
                    <thead className="bg-muted"><tr>{['Type','Record','Source','Updated'].map(label=><th key={label} scope="col">{label}</th>)}</tr></thead>
                    <tbody>
                      {data.slice(0,pageSize).map(row=>{
                        const href=url(page)+'&'+new URLSearchParams({kind:row.kind,source:row.source,key:row.record_key})
                        return <tr key={href} className="border-t">
                          <td>{labels[row.kind]}</td><td><Link className="font-medium underline" href={href}>{recordTitle(row.kind,row.record)}</Link></td>
                          <td>{row.source_label}</td><td>{new Date(row.updated_at).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})}</td>
                        </tr>
                      })}
                      {!data.length && <tr><td colSpan={4}>No matching shop records.</td></tr>}
                    </tbody>
                  </table>
                </div>
                <nav className="flex gap-4 text-sm" aria-label="Shop record pages">
                  {page>1 && <Link className="underline" href={url(page-1)}>Previous</Link>}
                  {data.length>pageSize && <Link className="underline" href={url(page+1)}>Next</Link>}
                </nav>
              </>}
        </section>
    )
}

function Details({row}) {
    const native=nativeLinks[row.kind]
    return <>
      <p className="text-sm text-muted-foreground">{labels[row.kind]} · {row.source_label}</p>
      {native && row.source==='website' && <Link className="text-sm underline" href={native+'/'+row.record_key}>Open record in its register</Link>}
      <Fields fields={recordFields(row.kind,row.record,row.source!=='website')}/>
    </>
}

function Fields({fields}) {
    return <dl className="grid gap-3 break-words rounded-lg border p-4 sm:grid-cols-2">
      {fields.map(([label,value])=><div key={label} className={Array.isArray(value) ? 'sm:col-span-2' : ''}>
        <dt className="text-sm text-muted-foreground">{label}</dt>
        <dd>{Array.isArray(value) && value.length && value.every(child=>Array.isArray(child) && typeof child[0]==='string' && child.length===2)
          ? <Fields fields={value}/>
          : Array.isArray(value)
            ? <ul className="space-y-2">{value.map((child,index)=><li key={index}>{Array.isArray(child) ? <Fields fields={child}/> : String(child ?? '')}</li>)}</ul>
            : <span className="whitespace-pre-wrap">{String(value)}</span>}</dd>
      </div>)}
    </dl>
}
