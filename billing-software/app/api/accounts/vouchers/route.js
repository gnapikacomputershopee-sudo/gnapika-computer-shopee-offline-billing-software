import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserContext } from '@/lib/auth';
import { isAccount, voucherKinds } from '@/lib/accounts';
import { supabaseService } from '@/lib/supabase';

const voucher=z.object({
    id:z.string().uuid(),
    request_id:z.string().uuid().optional(),
    edit_version:z.coerce.number().int().nonnegative().default(0),
    voucher_date:z.string().date(),
    kind:z.enum(voucherKinds),
    memo:z.string().trim().min(1).max(255),
    debit_account:z.string().refine(isAccount,'Choose a debit account.'),
    credit_account:z.string().refine(isAccount,'Choose a credit account.'),
    amount:z.coerce.number().min(.01).max(1e10).refine(value=>Number(value.toFixed(2))===value),
}).refine(value=>value.debit_account!==value.credit_account,{message:'Choose separate accounts.'});

export async function POST(request) {
    const context=await getCurrentUserContext();
    if (!context?.isOwner) return NextResponse.json({error:'Only a shop owner can change vouchers.'},{status:403});
    const parsed=voucher.safeParse(await request.json().catch(()=>null));
    if (!parsed.success) return NextResponse.json({error:parsed.error.issues[0].message},{status:400});
    const {request_id,...row}=parsed.data;
    if (row.edit_version && !request_id) return NextResponse.json({error:'An edit needs its own request ID.'},{status:400});
    const {data,error}=await supabaseService.rpc('save_shared_voucher',{
        p_org:context.organization_id,p_actor:context.user.id,p_request:request_id || row.id,p_voucher:row,
    });
    if (error) return NextResponse.json({error:error.code==='23505' ? 'This voucher has changed. Refresh and reopen it.' : 'Could not save the voucher.'},
        {status:error.code==='23505' ? 409 : error.code==='22023' ? 400 : 503});
    return NextResponse.json({id:row.id,edit_version:data},{status:row.edit_version ? 200 : 201});
}
