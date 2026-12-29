BEGIN;

-- Allow the server role to resolve desktop catalog links for customer/product views.
GRANT SELECT ON public.desktop_catalog_links TO service_role;

-- Payments collected on the website against desktop-synced invoices.
-- Kept separate so future desktop invoice pushes never overwrite website collections.
CREATE TABLE IF NOT EXISTS public.desktop_bill_payments (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    payment_date timestamptz NOT NULL DEFAULT now(),
    amount_paise bigint NOT NULL CHECK (amount_paise > 0),
    payment_method text NOT NULL DEFAULT 'Cash' CHECK (length(payment_method) BETWEEN 1 AND 50),
    transaction_ref text CHECK (transaction_ref IS NULL OR length(transaction_ref) <= 255),
    created_by_user_id uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (organization_id, source_id, invoice_id)
        REFERENCES public.desktop_synced_invoices(organization_id, source_id, invoice_id)
        ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS desktop_bill_payments_invoice_idx
    ON public.desktop_bill_payments (organization_id, source_id, invoice_id, payment_date);

ALTER TABLE public.desktop_bill_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.desktop_bill_payments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.desktop_bill_payments TO service_role;

-- Publish website collections back to paired desktops via pull_shop_records().
DROP TRIGGER IF EXISTS sync_shop_record ON public.desktop_bill_payments;
CREATE TRIGGER sync_shop_record
    AFTER INSERT OR UPDATE OR DELETE ON public.desktop_bill_payments
    FOR EACH ROW EXECUTE FUNCTION public.capture_shop_record();

-- Match a desktop-synced invoice to its canonical website customer UUID without ambiguity.
CREATE OR REPLACE FUNCTION public.match_desktop_customer_id(
    p_org uuid,
    p_source_id uuid,
    p_invoice jsonb,
    p_customer_name text
) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp
AS $$
DECLARE
    raw_customer_id text := p_invoice->>'customerId';
    matched uuid;
    phone_key text := nullif(public.catalog_phone(p_invoice->>'phone'), '');
    email_key text := nullif(lower(trim(coalesce(p_invoice->>'email', ''))), '');
    name_key text := nullif(lower(trim(coalesce(p_customer_name, ''))), '');
    matches uuid[];
BEGIN
    IF raw_customer_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        SELECT l.cloud_id INTO matched
        FROM public.desktop_catalog_links l
        JOIN public.customers c ON c.id = l.cloud_id AND c.organization_id = p_org
        WHERE l.organization_id = p_org
          AND l.source_id = p_source_id
          AND l.kind = 'customers'
          AND l.local_id = raw_customer_id::uuid
        LIMIT 1;
        IF matched IS NOT NULL THEN
            RETURN matched;
        END IF;

        SELECT c.id INTO matched
        FROM public.customers c
        WHERE c.organization_id = p_org AND c.id = raw_customer_id::uuid
        LIMIT 1;
        IF matched IS NOT NULL THEN
            RETURN matched;
        END IF;
    END IF;

    IF phone_key IS NOT NULL THEN
        SELECT array_agg(c.id) INTO matches
        FROM public.customers c
        WHERE c.organization_id = p_org
          AND (
            nullif(public.catalog_phone(c.phone_number), '') = phone_key
            OR nullif(public.catalog_phone(c.alt_phone_number), '') = phone_key
          );
        IF cardinality(matches) = 1 THEN
            RETURN matches[1];
        END IF;
    END IF;

    IF email_key IS NOT NULL THEN
        SELECT array_agg(c.id) INTO matches
        FROM public.customers c
        WHERE c.organization_id = p_org
          AND nullif(lower(trim(coalesce(c.email, ''))), '') = email_key;
        IF cardinality(matches) = 1 THEN
            RETURN matches[1];
        END IF;
    END IF;

    IF name_key IS NOT NULL
       AND length(name_key) >= 3
       AND name_key NOT LIKE '%walk-in%'
       AND name_key NOT LIKE '%walkin%'
       AND name_key NOT LIKE '%walk in%'
       AND name_key NOT LIKE '%counter customer%'
       AND name_key NOT LIKE '%cash customer%' THEN
        SELECT array_agg(c.id) INTO matches
        FROM public.customers c
        WHERE c.organization_id = p_org
          AND lower(trim(c.customer_name)) = name_key;
        IF cardinality(matches) = 1 THEN
            RETURN matches[1];
        END IF;
    END IF;

    RETURN NULL;
END $$;

REVOKE ALL ON FUNCTION public.match_desktop_customer_id(uuid, uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_desktop_customer_id(uuid, uuid, jsonb, text) TO service_role;

-- Sum website-collected payments for a desktop invoice that are not yet reflected in desktop's payments[] array.
CREATE OR REPLACE FUNCTION public.desktop_bill_unapplied_paise(
    p_org uuid,
    p_source_id uuid,
    p_invoice_id uuid,
    p_payments jsonb
) RETURNS bigint
LANGUAGE sql STABLE SET search_path = public, pg_temp
AS $$
    SELECT coalesce(sum(w.amount_paise), 0)::bigint
    FROM public.desktop_bill_payments w
    WHERE w.organization_id = p_org
      AND w.source_id = p_source_id
      AND w.invoice_id = p_invoice_id
      AND NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) dp
          WHERE dp->>'id' = w.id::text
      );
$$;

REVOKE ALL ON FUNCTION public.desktop_bill_unapplied_paise(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.desktop_bill_unapplied_paise(uuid, uuid, uuid, jsonb) TO service_role;

-- Recreate billing_register keeping identical columns while mapping desktop customers
-- and folding in unapplied website payments without double-counting.
CREATE OR REPLACE VIEW public.billing_register WITH (security_invoker = true) AS
SELECT i.organization_id,
       i.id::text AS id,
       NULL::uuid AS desktop_source_id,
       i.invoice_number,
       i.invoice_date::date AS invoice_date,
       i.total_grand_amount,
       i.amount_paid,
       i.balance_due,
       i.payment_method,
       CASE WHEN c.id IS NOT NULL THEN jsonb_build_object(
           'id', c.id,
           'customer_name', c.customer_name,
           'phone_number', c.phone_number,
           'email', c.email
       ) END AS customers,
       concat_ws(' ', i.invoice_number, c.customer_name, c.phone_number, c.alt_phone_number) AS search_text
FROM public.invoices i
LEFT JOIN public.customers c ON c.id = i.customer_id AND c.organization_id = i.organization_id
UNION ALL
SELECT d.organization_id,
       d.invoice_id::text,
       d.source_id,
       d.invoice_number,
       d.bill_date,
       (d.total_paise::numeric / 100)::numeric,
       (eff.paid_paise::numeric / 100)::numeric,
       ((d.total_paise - eff.paid_paise)::numeric / 100)::numeric,
       (d.invoice->>'method')::text,
       jsonb_build_object(
           'id', matched.customer_id,
           'customer_name', coalesce(mc.customer_name, d.customer_name),
           'phone_number', coalesce(nullif(d.invoice->>'phone', ''), mc.phone_number),
           'email', coalesce(nullif(d.invoice->>'email', ''), mc.email)
       ),
       concat_ws(' ', d.search_text, mc.customer_name, mc.phone_number, mc.alt_phone_number)
FROM public.desktop_synced_invoices d
CROSS JOIN LATERAL (
    SELECT least(
        d.total_paise,
        d.paid_paise + public.desktop_bill_unapplied_paise(d.organization_id, d.source_id, d.invoice_id, d.payments)
    ) AS paid_paise
) eff
CROSS JOIN LATERAL (
    SELECT public.match_desktop_customer_id(d.organization_id, d.source_id, d.invoice, d.customer_name) AS customer_id
) matched
LEFT JOIN public.customers mc ON mc.id = matched.customer_id AND mc.organization_id = d.organization_id;

REVOKE ALL ON public.billing_register FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.billing_register TO service_role;

-- Atomic, idempotent payment collection for desktop-synced bills on the website.
CREATE OR REPLACE FUNCTION public.collect_desktop_bill_payment(
    p_payment_id uuid,
    p_organization_id uuid,
    p_source_id uuid,
    p_invoice_id uuid,
    p_requested_amount numeric,
    p_payment_method text,
    p_transaction_ref text,
    p_payment_date timestamptz,
    p_user_id uuid DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
    bill public.desktop_synced_invoices;
    entry public.desktop_bill_payments;
    unapplied bigint;
    effective_paid bigint;
    due_paise bigint;
    requested_paise bigint;
    was_new boolean := false;
    matched_customer uuid;
    customer_json jsonb;
    merged_payments jsonb;
BEGIN
    SELECT * INTO bill
    FROM public.desktop_synced_invoices
    WHERE organization_id = p_organization_id
      AND source_id = p_source_id
      AND invoice_id = p_invoice_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Desktop invoice not found.' USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO entry FROM public.desktop_bill_payments WHERE id = p_payment_id;
    IF FOUND THEN
        IF entry.organization_id <> p_organization_id
           OR entry.source_id <> p_source_id
           OR entry.invoice_id <> p_invoice_id THEN
            RAISE EXCEPTION 'Payment ID is already in use.' USING ERRCODE = '23505';
        END IF;
    ELSE
        unapplied := public.desktop_bill_unapplied_paise(p_organization_id, p_source_id, p_invoice_id, bill.payments);
        effective_paid := least(bill.total_paise, bill.paid_paise + unapplied);
        due_paise := bill.total_paise - effective_paid;
        IF due_paise <= 0 THEN
            RAISE EXCEPTION 'This invoice is already paid.' USING ERRCODE = '22023';
        END IF;
        requested_paise := round(p_requested_amount * 100)::bigint;
        IF requested_paise IS NULL OR requested_paise <= 0 THEN
            RAISE EXCEPTION 'Enter a positive payment amount.' USING ERRCODE = '22023';
        END IF;
        requested_paise := least(due_paise, requested_paise);

        INSERT INTO public.desktop_bill_payments (
            id, organization_id, source_id, invoice_id, payment_date,
            amount_paise, payment_method, transaction_ref, created_by_user_id
        ) VALUES (
            p_payment_id, p_organization_id, p_source_id, p_invoice_id,
            coalesce(p_payment_date, now()), requested_paise,
            coalesce(nullif(trim(p_payment_method), ''), 'Cash'),
            nullif(trim(coalesce(p_transaction_ref, '')), ''), p_user_id
        ) RETURNING * INTO entry;
        was_new := true;
    END IF;

    unapplied := public.desktop_bill_unapplied_paise(p_organization_id, p_source_id, p_invoice_id, bill.payments);
    effective_paid := least(bill.total_paise, bill.paid_paise + unapplied);
    due_paise := bill.total_paise - effective_paid;
    matched_customer := public.match_desktop_customer_id(p_organization_id, p_source_id, bill.invoice, bill.customer_name);

    SELECT to_jsonb(selected) INTO customer_json
    FROM (
        SELECT c.id, c.customer_name, c.phone_number, c.email, c.address, c.gstin
        FROM public.customers c
        WHERE c.id = matched_customer AND c.organization_id = p_organization_id
    ) selected;

    IF customer_json IS NULL THEN
        customer_json := jsonb_build_object(
            'id', NULL,
            'customer_name', bill.customer_name,
            'phone_number', nullif(bill.invoice->>'phone', ''),
            'email', nullif(bill.invoice->>'email', '')
        );
    END IF;

    SELECT coalesce(jsonb_agg(item ORDER BY item->>'payment_date', item->>'id'), '[]'::jsonb)
    INTO merged_payments
    FROM (
        SELECT jsonb_build_object(
            'id', coalesce(dp->>'id', 'desktop:' || row_number() OVER ()),
            'payment_date', coalesce(dp->>'date', bill.bill_date::text),
            'amount', (coalesce((dp->>'amount')::numeric, 0) / 100),
            'payment_method', coalesce(dp->>'method', 'Cash'),
            'transaction_ref', 'Desktop',
            'source', 'desktop'
        ) AS item
        FROM jsonb_array_elements(coalesce(bill.payments, '[]'::jsonb)) dp
        UNION ALL
        SELECT jsonb_build_object(
            'id', w.id::text,
            'payment_date', w.payment_date,
            'amount', (w.amount_paise::numeric / 100),
            'payment_method', w.payment_method,
            'transaction_ref', coalesce(w.transaction_ref, 'Website Collection'),
            'source', 'website'
        ) AS item
        FROM public.desktop_bill_payments w
        WHERE w.organization_id = p_organization_id
          AND w.source_id = p_source_id
          AND w.invoice_id = p_invoice_id
          AND NOT EXISTS (
              SELECT 1
              FROM jsonb_array_elements(coalesce(bill.payments, '[]'::jsonb)) dp
              WHERE dp->>'id' = w.id::text
          )
    ) combined;

    RETURN jsonb_build_object(
        'invoice', jsonb_build_object(
            'id', bill.invoice_id::text,
            'desktop_source_id', bill.source_id,
            'invoice_number', bill.invoice_number,
            'invoice_date', bill.bill_date,
            'total_grand_amount', (bill.total_paise::numeric / 100),
            'amount_paid', (effective_paid::numeric / 100),
            'balance_due', (due_paise::numeric / 100),
            'payment_method', coalesce(bill.invoice->>'method', 'Cash'),
            'customers', customer_json
        ),
        'payments', merged_payments,
        'amount', (entry.amount_paise::numeric / 100),
        'new_amount_paid', (effective_paid::numeric / 100),
        'new_balance_due', (due_paise::numeric / 100),
        'created', was_new
    );
END $$;

REVOKE ALL ON FUNCTION public.collect_desktop_bill_payment(uuid, uuid, uuid, uuid, numeric, text, text, timestamptz, uuid)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.collect_desktop_bill_payment(uuid, uuid, uuid, uuid, numeric, text, text, timestamptz, uuid)
    TO service_role;

COMMIT;
