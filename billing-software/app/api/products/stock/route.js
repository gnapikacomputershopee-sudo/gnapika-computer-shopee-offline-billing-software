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
});

export async function POST(request) {
    const context=await getCurrentUserContext();
    if (!context) return NextResponse.json({error:'Unauthorized'},{status:401});
    if (!context.isOwner && !hasPermission(context.permissions,'inventory')) return NextResponse.json({error:'Forbidden'},{status:403});
    const parsed=adjustment.safeParse(await request.json().catch(()=>null));
    if (!parsed.success) return NextResponse.json({error:parsed.error.issues[0].message},{status:400});
    const values=parsed.data;
    const {data,error}=await supabaseService.rpc('adjust_shared_stock',{
        p_org:context.organization_id,p_actor:context.user.id,p_request:values.request_id ?? randomUUID(),
        p_product:values.product_id,p_branch:values.branch_id ?? context.branch_id ?? null,p_delta:values.quantity_to_add,
    });
    if (error) return NextResponse.json({error:['22023','23505'].includes(error.code) ? error.message : 'Could not adjust stock.'},
        {status:error.code==='23505' ? 409 : error.code==='22023' ? 400 : 503});
    return NextResponse.json({success:true,product_id:values.product_id,added_quantity:values.quantity_to_add,current_stock:Number(data),
        message:'Stock adjustment saved.'});
}
