-- Accounting postings reuse the transaction records in the billing app.
CREATE TABLE public.account_vouchers (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    recorded_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    voucher_date date NOT NULL,
    kind text NOT NULL CHECK (kind IN ('Journal','Receipt','Payment','Contra')),
    memo text NOT NULL CHECK (length(trim(memo)) BETWEEN 1 AND 255),
    debit_account text NOT NULL CHECK (debit_account IN
        ('CASH','BANK','AR','AP','SALES','GST_OUT','GST_IN','PURCHASES','EXPENSE','CAPITAL','CLEARING','COGS','INVENTORY')),
    credit_account text NOT NULL CHECK (credit_account IN
        ('CASH','BANK','AR','AP','SALES','GST_OUT','GST_IN','PURCHASES','EXPENSE','CAPITAL','CLEARING','COGS','INVENTORY')),
    amount numeric(15,2) NOT NULL CHECK (amount > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (debit_account <> credit_account)
);
CREATE INDEX ON public.account_vouchers (organization_id, voucher_date);
ALTER TABLE public.account_vouchers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_vouchers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.account_vouchers TO service_role;

CREATE VIEW public.account_postings AS
WITH sale AS (
    SELECT i.id, i.organization_id, (i.invoice_date AT TIME ZONE 'Asia/Kolkata')::date AS posted_on,
        i.invoice_number, i.total_grand_amount AS total, i.amount_paid, i.customer_id,
        CASE WHEN COALESCE(i.invoice_snapshot->>'gst_amount','') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN least(i.total_grand_amount, round((i.invoice_snapshot->>'gst_amount')::numeric, 2))
            ELSE 0 END AS tax
    FROM public.invoices i
    WHERE i.total_grand_amount > 0
), pay AS (
    SELECT p.id, s.organization_id, (p.payment_date AT TIME ZONE 'Asia/Kolkata')::date AS posted_on,
        s.invoice_number, s.customer_id, p.amount,
        CASE WHEN lower(trim(p.payment_method)) = 'cash' THEN 'CASH'
            WHEN lower(trim(p.payment_method)) IN ('bank', 'bank transfer', 'upi', 'card', 'cheque', 'neft', 'rtgs', 'imps')
                THEN 'BANK' ELSE 'CLEARING' END AS account
    FROM public.payments p JOIN sale s ON s.id = p.invoice_id AND s.organization_id = p.organization_id
    WHERE p.amount > 0
), paid_without_entry AS (
    SELECT s.*, greatest(s.amount_paid - coalesce(has_payment.total, 0), 0) AS difference
    FROM sale s LEFT JOIN LATERAL (
        SELECT sum(amount) AS total FROM public.payments
        WHERE invoice_id = s.id AND organization_id = s.organization_id AND amount > 0
    ) has_payment ON true
    WHERE s.amount_paid > 0
), purchase AS (
    SELECT r.id, r.organization_id, (r.receipt_date AT TIME ZONE 'Asia/Kolkata')::date AS posted_on,
        r.receipt_number, r.supplier_id,
        CASE WHEN COALESCE(snapshot.totals->>'grand_total','') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN round((snapshot.totals->>'grand_total')::numeric, 2) ELSE coalesce(nullif((to_jsonb(r)->>'total_amount')::numeric,0), line_totals.total, 0) END AS total,
        CASE WHEN COALESCE(snapshot.totals->>'taxable_total','') ~ '^[0-9]+(\.[0-9]+)?$'
            THEN round((snapshot.totals->>'taxable_total')::numeric, 2) ELSE line_totals.taxable END AS taxable
    FROM public.purchase_receipts r LEFT JOIN LATERAL (
        SELECT details->'totals' AS totals FROM public.audit_logs
        WHERE entity_id = r.id AND organization_id = r.organization_id AND action = 'CREATE_PURCHASE_INVOICE'
        ORDER BY "timestamp" DESC LIMIT 1
    ) snapshot ON true LEFT JOIN LATERAL (
        SELECT round(sum(quantity * purchase_price),2) AS taxable,
            round(sum(quantity * purchase_price * (1 + gst_rate / 100)),2) AS total
        FROM public.purchase_receipt_items WHERE receipt_id = r.id
    ) line_totals ON true
    WHERE r.status = 'RECEIVED'
), expense AS (
    SELECT id, organization_id, expense_date, reason, cost,
        CASE WHEN lower(trim(payment_method)) = 'cash' THEN 'CASH'
            WHEN lower(trim(payment_method)) IN ('bank', 'bank transfer', 'upi', 'card', 'cheque', 'neft', 'rtgs', 'imps')
                THEN 'BANK' ELSE 'CLEARING' END AS account
    FROM public.daily_expenses WHERE cost > 0
)
SELECT s.organization_id, s.posted_on, 'Sale'::text AS kind, s.id AS source_id, s.invoice_number::text AS reference,
    s.customer_id AS party_id, line.account AS account, line.debit::numeric AS debit, line.credit::numeric AS credit
FROM sale s CROSS JOIN LATERAL (VALUES ('AR',s.total,0),('SALES',0,s.total - s.tax),('GST_OUT',0,s.tax)) line(account,debit,credit)
WHERE line.debit > 0 OR line.credit > 0
UNION ALL
SELECT p.organization_id,p.posted_on,'Collection',p.id,p.invoice_number,p.customer_id,line.account,line.debit,line.credit
FROM pay p CROSS JOIN LATERAL (VALUES (p.account,p.amount,0),('AR',0,p.amount)) line(account,debit,credit)
UNION ALL
SELECT p.organization_id,p.posted_on,'Legacy collection',p.id,p.invoice_number,p.customer_id,line.account,line.debit,line.credit
FROM paid_without_entry p CROSS JOIN LATERAL (VALUES ('CLEARING',p.difference,0),('AR',0,p.difference)) line(account,debit,credit)
WHERE p.difference > 0
UNION ALL
SELECT r.organization_id,r.posted_on,'Purchase',r.id,r.receipt_number,r.supplier_id,line.account,line.debit,line.credit
FROM purchase r CROSS JOIN LATERAL (
    VALUES ('PURCHASES', least(coalesce(r.taxable,r.total),r.total),0),
           ('GST_IN', greatest(r.total - coalesce(r.taxable,r.total),0),0),('AP',0,r.total)
) line(account,debit,credit)
WHERE r.total > 0 AND (line.debit > 0 OR line.credit > 0)
UNION ALL
SELECT e.organization_id,e.expense_date,'Expense',e.id,e.reason,NULL,line.account,line.debit,line.credit
FROM expense e CROSS JOIN LATERAL (VALUES ('EXPENSE',e.cost,0),(e.account,0,e.cost)) line(account,debit,credit)
UNION ALL
SELECT v.organization_id,v.voucher_date,v.kind,v.id,v.memo,NULL,line.account,line.debit,line.credit
FROM public.account_vouchers v CROSS JOIN LATERAL (
    VALUES (v.debit_account,v.amount,0),(v.credit_account,0,v.amount)
) line(account,debit,credit);

REVOKE ALL ON public.account_postings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.account_postings TO service_role;

CREATE FUNCTION public.account_trial_balance(p_organization uuid, p_from date, p_to date)
RETURNS TABLE (account text, opening numeric, debit numeric, credit numeric, closing numeric)
LANGUAGE sql STABLE SET search_path = public, pg_temp
AS $$
  SELECT p.account,
    coalesce(sum(p.debit - p.credit) FILTER (WHERE p.posted_on < p_from),0),
    coalesce(sum(p.debit) FILTER (WHERE p.posted_on >= p_from),0),
    coalesce(sum(p.credit) FILTER (WHERE p.posted_on >= p_from),0),
    sum(p.debit - p.credit)
  FROM public.account_postings p
  WHERE p.organization_id = p_organization AND p.posted_on <= p_to
  GROUP BY p.account ORDER BY p.account
$$;
REVOKE ALL ON FUNCTION public.account_trial_balance(uuid,date,date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.account_trial_balance(uuid,date,date) TO service_role;
