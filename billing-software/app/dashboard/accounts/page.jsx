import Link from 'next/link';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { VoucherEntry } from '@/components/accounts/VoucherEntry';
import { accountName, accounts, isAccount } from '@/lib/accounts';
import { getCurrentUserContext, hasPermission } from '@/lib/auth';
import { formatCurrency } from '@/lib/formatters';
import { shopDateParts } from '@/lib/posInvoice';
import { supabaseService } from '@/lib/supabase';
export const dynamic = 'force-dynamic';
const pageSize = 40;
const input = 'mt-1 block w-full rounded border border-slate-400 bg-white px-2 py-2 font-normal text-slate-900';
const cell = 'px-3 py-2 text-right whitespace-nowrap tabular-nums';
const money = (value) => formatCurrency(Number(value));
const balance = (value) => Number(value) === 0 ? '₹0.00' : money(Math.abs(Number(value))) + (Number(value) > 0 ? ' Dr' : ' Cr');
const dateFilter = z.string().date();
export default async function AccountsPage({ searchParams: queryParams }) {
    const searchParams = await queryParams || {};
    const context = await getCurrentUserContext();
    if (!context)
        redirect('/auth/login');
    if (!hasPermission(context.permissions, 'reports'))
        redirect('/dashboard');
    const { year, month, day } = shopDateParts();
    const today = `${year}-${month}-${day}`;
    const startOfYear = `${Number(year) - (Number(month) < 4 ? 1 : 0)}-04-01`;
    const from = dateFilter.safeParse(searchParams.from).data || startOfYear;
    const to = dateFilter.safeParse(searchParams.to).data || today;
    const account = searchParams.account && isAccount(searchParams.account) ? searchParams.account : '';
    const page = Math.min(100000, Math.max(1, parseInt(searchParams.page || '1', 10) || 1));
    const org = context.organization_id;
    const postingQuery = supabaseService.from('shared_account_postings')
        .select('posted_on, kind, source_id, reference, account, debit, credit', { count: 'exact' })
        .eq('organization_id', org).gte('posted_on', from).lte('posted_on', to);
    if (account)
        postingQuery.eq('account', account);
    const [trial, postings, vouchers] = from <= to ? await Promise.all([
        supabaseService.rpc('shared_trial_balance', { p_organization: org, p_from: from, p_to: to }),
        postingQuery.order('posted_on', { ascending: false }).order('kind').order('source_id').order('account')
            .order('debit').range((page - 1) * pageSize, page * pageSize - 1),
        context.isOwner ? supabaseService.from('account_vouchers').select('id,voucher_date,kind,memo,debit_account,credit_account,amount,edit_version')
            .eq('organization_id',org).gte('voucher_date',from).lte('voucher_date',to).order('voucher_date',{ascending:false})
            .order('created_at',{ascending:false}).range((page - 1) * pageSize, page * pageSize - 1) : {data:[]},
    ]) : [{ data: null, error: null }, { data: null, error: null, count: 0 }, {data:[]}];
    const trialRows = (trial.data || []);
    const journal = postings.data || [];
    const pages = Math.max(1, Math.ceil((postings.count || 0) / pageSize));
    const pageLink = (target, filter = account) => '/dashboard/accounts?' + new URLSearchParams({ from, to, account: filter, page: String(target) });
    const debitTotal = trialRows.reduce((sum, row) => sum + Number(row.debit), 0);
    const creditTotal = trialRows.reduce((sum, row) => sum + Number(row.credit), 0);
    return <div className="space-y-5 text-slate-900">
    <header className="rounded-lg border border-slate-300 bg-white p-4 sm:p-5">
      <h1 className="text-2xl font-bold">Accounts</h1>
      <form action="/dashboard/accounts" method="get" className="mt-4 grid gap-3 text-sm font-semibold sm:grid-cols-[1fr_1fr_1.4fr_auto] sm:items-end">
        <label>From<input name="from" type="date" defaultValue={from} required className={input}/></label>
        <label>Through<input name="to" type="date" defaultValue={to} required className={input}/></label>
        <label>Ledger<select name="account" defaultValue={account} className={input}><option value="">All accounts</option>{Object.entries(accounts).map(([code, name]) => <option key={code} value={code}>{name}</option>)}</select></label>
        <button type="submit" className="rounded bg-emerald-800 px-4 py-2 text-white">Apply</button>
      </form>
    </header>
    {context.isOwner && <VoucherEntry date={today}/>}
    {context.isOwner && vouchers.data?.length>0 && <details className="rounded-lg border bg-white p-4">
      <summary className="cursor-pointer font-bold">Edit shared vouchers</summary>
      <div className="mt-3 space-y-2">{vouchers.data.map(v=> <VoucherEntry key={v.id+':'+v.edit_version} date={today} existing={v}/>)}</div>
    </details>}
    {(trial.error || postings.error || from > to) && <p role="alert" className="rounded border border-amber-300 bg-amber-50 p-3">
      {from > to ? 'Choose an end date on or after the start date.' : 'Accounts data could not be loaded. Check the database migration and connection.'}
    </p>}
    {!trial.error && from <= to && <section className="rounded-lg border border-slate-300 bg-white">
      <h2 className="border-b border-slate-200 px-4 py-3 font-bold">Trial balance</h2>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="bg-slate-100"><tr><th className="p-3">Account</th><th className={cell}>Opening</th><th className={cell}>Debits</th><th className={cell}>Credits</th><th className={cell}>Closing</th></tr></thead>
        <tbody>{trialRows.map(row => <tr key={row.account} className="border-t border-slate-200">
          <td className="px-3 py-2"><Link className="font-semibold text-emerald-800 underline" href={pageLink(1, isAccount(row.account) ? row.account : '')}>{accountName(row.account)}</Link></td>
          <td className={cell}>{balance(row.opening)}</td><td className={cell}>{money(row.debit)}</td><td className={cell}>{money(row.credit)}</td><td className={cell}>{balance(row.closing)}</td>
        </tr>)}</tbody>
        <tfoot className="border-t border-slate-300 bg-slate-50 font-bold"><tr><th className="p-3">Period totals</th><td></td><td className={cell}>{money(debitTotal)}</td><td className={cell}>{money(creditTotal)}</td><td></td></tr></tfoot>
      </table></div>
    </section>}
    {!postings.error && from <= to && <section className="rounded-lg border border-slate-300 bg-white">
      <h2 className="border-b border-slate-200 px-4 py-3 font-bold">{account ? accountName(account) + ' ledger' : 'Day book'}</h2>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="bg-slate-100"><tr><th className="p-3">Date</th><th>Voucher</th><th>Reference</th><th>Account</th><th className={cell}>Debit</th><th className={cell}>Credit</th></tr></thead>
        <tbody>{journal.map((row, index) => <tr className="border-t border-slate-200" key={`${row.source_id}:${row.account}:${index}`}>
          <td className="whitespace-nowrap px-3 py-2">{row.posted_on}</td><td className="pr-3">{row.kind}</td><td className="pr-3">{row.reference}</td><td>{accountName(row.account)}</td>
          <td className={cell}>{Number(row.debit) ? money(row.debit) : '–'}</td><td className={cell}>{Number(row.credit) ? money(row.credit) : '–'}</td>
        </tr>)}</tbody>
      </table></div>
      {!journal.length && <p className="p-4 text-sm text-slate-600">No postings match these dates.</p>}
      {pages > 1 && <nav aria-label="Day book pages" className="flex items-center gap-4 border-t p-3 text-sm">
        {page > 1 && <Link className="underline" href={pageLink(page - 1)}>Previous</Link>}
        <span>Page {page} of {pages}</span>
        {page < pages && <Link className="underline" href={pageLink(page + 1)}>Next</Link>}
      </nav>}
    </section>}
  </div>;
}
