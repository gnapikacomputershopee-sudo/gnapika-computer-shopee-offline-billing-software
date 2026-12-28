BEGIN;
CREATE VIEW public.billing_register WITH (security_invoker = true) AS
SELECT i.organization_id, i.id::text AS id, NULL::uuid AS desktop_source_id,
       i.invoice_number, i.invoice_date::date AS invoice_date,
       i.total_grand_amount, i.amount_paid, i.balance_due, i.payment_method,
       CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id',c.id,'customer_name',c.customer_name,
           'phone_number',c.phone_number,'email',c.email) END AS customers,
       concat_ws(' ',i.invoice_number,c.customer_name,c.phone_number,c.alt_phone_number) AS search_text
FROM public.invoices i
LEFT JOIN public.customers c ON c.id=i.customer_id AND c.organization_id=i.organization_id
UNION ALL
SELECT d.organization_id, d.invoice_id::text, d.source_id, d.invoice_number, d.bill_date,
       d.total_paise::numeric/100, d.paid_paise::numeric/100, (d.total_paise-d.paid_paise)::numeric/100,
       (d.invoice->>'method')::text,
       jsonb_build_object('customer_name',d.customer_name,'phone_number',d.invoice->>'phone','email',d.invoice->>'email'),
       d.search_text
FROM public.desktop_synced_invoices d;
REVOKE ALL ON public.billing_register FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.billing_register TO service_role;

CREATE FUNCTION public.billing_register_totals(p_org uuid)
RETURNS TABLE(invoice_count bigint, due_count bigint, billed numeric, paid numeric, due numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public, pg_temp
AS $$
    SELECT count(*), count(*) FILTER (WHERE balance_due>0), coalesce(sum(total_grand_amount),0),
           coalesce(sum(amount_paid),0), coalesce(sum(balance_due),0)
    FROM public.billing_register WHERE organization_id=p_org
$$;
REVOKE ALL ON FUNCTION public.billing_register_totals(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.billing_register_totals(uuid) TO service_role;
COMMIT;
