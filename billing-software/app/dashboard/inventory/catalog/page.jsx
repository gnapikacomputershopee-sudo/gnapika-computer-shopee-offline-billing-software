import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUserContext } from '@/lib/auth'
import { supabaseService } from '@/lib/supabase'
import { formatCurrency } from '@/lib/formatters'

const path='/dashboard/inventory/catalog'
const pageSize=25

export default async function CatalogPage({searchParams}) {
    const context=await getCurrentUserContext()
    if (!context) redirect('/auth/login')
    const {q,p}=await searchParams
    const term=typeof q==='string' ? q.trim().slice(0,100) : ''
    const page=typeof p==='string' && /^\d{1,6}$/.test(p) ? Math.max(1,Number(p)) : 1
    const listing=n=>path+'?'+new URLSearchParams({q:term,p:String(n)})
    let query=supabaseService.from('products')
        .select('id,name,sku,description,catalog_details,product_categories(name),product_barcodes(barcode_value)')
        .eq('organization_id',context.organization_id).order('name').order('id')
    if (term) {
        const pattern='%'+term.replace(/[\\%_*]/g,'\\$&')+'%'
        const escaped='"'+pattern.replace(/[\\"]/g,'\\$&')+'"'
        query=query.or('name.ilike.'+escaped+',sku.ilike.'+escaped+',catalog_details->>barcode.ilike.'+escaped)
    }
    const offset=(page-1)*pageSize
    const {data,error}=await query.range(offset,offset+pageSize)
    return (
        <section className="mx-auto max-w-6xl space-y-5 p-4 sm:p-8">
          <Link className="text-sm underline" href="/dashboard/inventory">Back to inventory</Link>
          <h1 className="text-2xl font-semibold">Product catalog</h1>
          <form className="flex max-w-xl gap-2">
            <input name="q" type="search" aria-label="Search products" maxLength={100} defaultValue={term}
                placeholder="Product name, item code or barcode" className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2"/>
            <button className="rounded-md border px-4 py-2">Search</button>
          </form>
          {error ? <p role="alert">The product catalog is temporarily unavailable.</p> : <>
            <div className="divide-y overflow-hidden rounded-lg border bg-background">
              {data.slice(0,pageSize).map(product=><Product key={product.id} product={product}/>)}
              {!data.length && <p className="p-4">No matching products.</p>}
            </div>
            <nav className="flex gap-4 text-sm" aria-label="Product catalog pages">
              {page>1 && <Link className="underline" href={listing(page-1)}>Previous</Link>}
              {data.length>pageSize && <Link className="underline" href={listing(page+1)}>Next</Link>}
            </nav>
          </>}
        </section>
    )
}

function Product({product}) {
    const details=product.catalog_details || {}
    const barcodes=Array.isArray(product.product_barcodes) ? product.product_barcodes : [product.product_barcodes]
    const values=[
        ['Barcode',barcodes.map(row=>row?.barcode_value).filter(Boolean).join(', ')],
        ['Category',product.product_categories?.name || details.category],
        ['Brand',details.brand],['Model',details.model],['Unit',details.unit],['HSN/SAC',details.hsn],
        ['Selling price',details.price!=null ? formatCurrency(details.price/100) : ''],
        ['Purchase cost',details.purchaseCost!=null ? formatCurrency(details.purchaseCost/100) : ''],
        ['GST',details.tax!=null ? details.tax/100+'%' : ''],
        ['Warranty',details.warrantyMonths ? details.warrantyProvider+' · '+details.warrantyMonths+' months' : ''],
        ['Warranty terms',details.warrantyTerms],['Description',product.description],
    ].filter(([,value])=>value)
    return (
        <details className="p-4">
          <summary className="cursor-pointer font-medium">{product.name} <span className="text-sm font-normal text-muted-foreground">· {product.sku}</span></summary>
          {values.length ? <dl className="mt-4 grid grid-cols-2 gap-4 text-sm md:grid-cols-3">
            {values.map(([label,value])=><div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-words">{value}</dd></div>)}
          </dl> : <p className="mt-4 text-sm text-muted-foreground">No additional product details.</p>}
        </details>
    )
}
