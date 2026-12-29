import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { supabaseService } from '@/lib/supabase';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';

const adjustment=z.object({
    request_id:z.string().uuid().optional(),
    product_id:z.string().uuid(),
    branch_id:z.string().uuid().nullable().optional(),
    quantity_to_add:z.union([z.string(),z.number()]).transform(Number).refine(value=>
        Number.isFinite(value) && value!==0 && Math.abs(value)<=1000000 && Number(value.toFixed(3))===value,
    'Use a positive or negative quantity with up to three decimal places.'),
    serial_numbers:z.array(z.string().trim().min(1).max(100)).max(1000).default([]),
}).refine(value=>!value.serial_numbers.length || value.serial_numbers.length===Math.abs(value.quantity_to_add),{
    message:'Enter one serial number per unit adjusted, or leave serial numbers empty.',
});

export async function POST(request) {
    const context=await getCurrentUserContext();
    if (!context) return NextResponse.json({error:'Unauthorized'},{status:401});
    if (!context.isOwner && !hasPermission(context.permissions,'inventory')) return NextResponse.json({error:'Forbidden'},{status:403});
    const parsed=adjustment.safeParse(await request.json().catch(()=>null));
    if (!parsed.success) return NextResponse.json({error:parsed.error.issues[0].message},{status:400});
    const values=parsed.data;
    const uniqueSerials=[];
    const seen=new Set();
    for (const serial of values.serial_numbers) {
        const key=serial.toUpperCase();
        if (seen.has(key)) return NextResponse.json({error:`Serial number ${serial} is entered more than once.`},{status:400});
        seen.add(key);
        uniqueSerials.push(serial);
    }
    const {data,error}=await supabaseService.rpc('adjust_shared_stock',{
        p_org:context.organization_id,p_actor:context.user.id,p_request:values.request_id ?? randomUUID(),
        p_product:values.product_id,p_branch:values.branch_id ?? context.branch_id ?? null,p_delta:values.quantity_to_add,
    });
    if (error) return NextResponse.json({error:['22023','23505'].includes(error.code) ? error.message : 'Could not adjust stock.'},
        {status:error.code==='23505' ? 409 : error.code==='22023' ? 400 : 503});
    if (uniqueSerials.length) {
        if (values.quantity_to_add>0) {
            await supabaseService.from('product_barcodes').upsert(
                uniqueSerials.map(serial=>({product_id:values.product_id,barcode_value:serial,barcode_type:'CODE128'})),
                {onConflict:'barcode_value',ignoreDuplicates:true},
            );
        } else {
            await supabaseService.from('product_barcodes')
                .delete()
                .eq('product_id',values.product_id)
                .in('barcode_value',uniqueSerials);
        }
        await supabaseService.from('audit_logs').insert({
            organization_id:context.organization_id,
            user_id:context.user.id,
            action:'ADJUST_STOCK_SERIALS',
            entity_type:'PRODUCT',
            entity_id:values.product_id,
            details:{quantity_to_add:values.quantity_to_add,serial_numbers:uniqueSerials,branch_id:values.branch_id ?? context.branch_id ?? null},
            timestamp:new Date().toISOString(),
        });
    }
    return NextResponse.json({success:true,product_id:values.product_id,added_quantity:values.quantity_to_add,current_stock:Number(data),
        serial_numbers:uniqueSerials,message:'Stock adjustment saved.'});
}

