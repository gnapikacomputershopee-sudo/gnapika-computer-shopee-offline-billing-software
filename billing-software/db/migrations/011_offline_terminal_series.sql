-- Reserve unique terminal series so a paired device can issue final numbers offline.
CREATE TABLE public.pos_terminals (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    staff_id uuid NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
    sequence_number integer GENERATED ALWAYS AS IDENTITY (MAXVALUE 65535) UNIQUE,
    series text GENERATED ALWAYS AS (upper(lpad(to_hex(sequence_number), 4, '0'))) STORED UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pos_terminals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pos_terminals FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.pos_terminals TO service_role;

CREATE OR REPLACE FUNCTION public.commit_pos_invoice(
    p_invoice_id uuid,
    p_organization_id uuid,
    p_user_id uuid,
    p_customer_id uuid,
    p_branch_id uuid,
    p_issued_at timestamptz,
    p_invoice_snapshot jsonb,
    p_transaction_ref text
) RETURNS public.invoices
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
    saved public.invoices;
    item record;
    branch uuid;
    fiscal_year integer;
    prefix text;
    next_number bigint;
    terminal_id uuid := (p_invoice_snapshot->>'terminal_id')::uuid;
    issued_number text := p_invoice_snapshot->>'invoice_number';
    terminal_series text;
    subtotal numeric := 0;
    tax numeric;
    total numeric;
    paid numeric;
    service_charge numeric;
    method text := p_invoice_snapshot->>'payment_method';
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('pos:' || p_organization_id::text, 0));
    SELECT * INTO saved FROM public.invoices WHERE id = p_invoice_id;
    IF FOUND THEN
        IF saved.organization_id <> p_organization_id
            OR saved.created_by_user_id IS DISTINCT FROM p_user_id
            OR saved.invoice_snapshot->'request' IS DISTINCT FROM p_invoice_snapshot THEN
            RAISE EXCEPTION 'Invoice ID is already assigned to another sale' USING ERRCODE = '23505';
        END IF;
        RETURN saved;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_customer_id AND organization_id = p_organization_id)
        OR NOT EXISTS (SELECT 1 FROM public.user_profiles WHERE id = p_user_id AND organization_id = p_organization_id) THEN
        RAISE EXCEPTION 'Select a customer and staff profile belonging to this shop' USING ERRCODE = '22023';
    END IF;

    IF p_branch_id IS NOT NULL THEN
        SELECT id INTO branch FROM public.branches WHERE id = p_branch_id AND organization_id = p_organization_id;
        IF branch IS NULL THEN
            RAISE EXCEPTION 'Select a branch belonging to this shop' USING ERRCODE = '22023';
        END IF;
    ELSE
        SELECT id INTO branch FROM public.branches WHERE organization_id = p_organization_id
        ORDER BY created_at, id LIMIT 1;
        IF branch IS NULL THEN
            INSERT INTO public.branches (organization_id, name) VALUES (p_organization_id, 'Main Branch')
            ON CONFLICT (organization_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id INTO branch;
        END IF;
    END IF;

    FOR item IN
        SELECT * FROM jsonb_to_recordset(p_invoice_snapshot->'items')
        AS line(product_id uuid, quantity numeric, unit_price numeric, discount numeric)
    LOOP
        IF NOT EXISTS (SELECT 1 FROM public.products WHERE id = item.product_id AND organization_id = p_organization_id) THEN
            RAISE EXCEPTION 'An invoice product no longer exists in this shop' USING ERRCODE = '22023';
        END IF;
        subtotal := subtotal + greatest(0, item.quantity * item.unit_price - item.discount);
    END LOOP;

    service_charge := (p_invoice_snapshot->>'service_charge')::numeric;
    subtotal := round(subtotal + service_charge, 2);
    tax := 2 * round(subtotal * 0.09, 2);
    total := subtotal + tax;
    paid := least(total, round(COALESCE((p_invoice_snapshot->>'amount_paid')::numeric, total), 2));
    fiscal_year := extract(year FROM p_issued_at AT TIME ZONE 'Asia/Kolkata')::integer
        - CASE WHEN extract(month FROM p_issued_at AT TIME ZONE 'Asia/Kolkata') < 4 THEN 1 ELSE 0 END;
    IF terminal_id IS NOT NULL OR issued_number IS NOT NULL THEN
        SELECT series INTO terminal_series FROM public.pos_terminals
        WHERE id = terminal_id AND organization_id = p_organization_id AND staff_id = p_user_id;
        IF terminal_series IS NULL OR issued_number IS NULL THEN
            RAISE EXCEPTION 'The offline billing terminal is not assigned to this account' USING ERRCODE = '22023';
        END IF;
        prefix := format('G%s%s/%s/', to_char(fiscal_year % 100, 'FM00'),
            to_char((fiscal_year + 1) % 100, 'FM00'), terminal_series);
        IF issued_number !~ ('^' || prefix || '[0-9]{5}$') OR right(issued_number, 5) = '00000' THEN
            RAISE EXCEPTION 'The invoice number is outside the terminal series for this fiscal year'
                USING ERRCODE = '22023';
        END IF;
    ELSE
        prefix := format('GCS%s-%s/', to_char(fiscal_year % 100, 'FM00'), to_char((fiscal_year + 1) % 100, 'FM00'));
        PERFORM pg_advisory_xact_lock(hashtextextended('invoice-series:' || prefix, 0));
        SELECT COALESCE(max(substring(invoice_number FROM length(prefix) + 1)::bigint), 0) + 1
        INTO next_number
        FROM public.invoices WHERE invoice_number ~ ('^' || prefix || '[0-9]{1,16}$');
        issued_number := prefix || next_number;
    END IF;

    INSERT INTO public.invoices (
        id, organization_id, branch_id, customer_id, invoice_number, invoice_date,
        total_grand_amount, amount_paid, balance_due, payment_method, invoice_snapshot, created_by_user_id
    ) VALUES (
        p_invoice_id, p_organization_id, branch, p_customer_id, issued_number, p_issued_at,
        total, paid, total - paid, method,
        p_invoice_snapshot || jsonb_build_object('request', p_invoice_snapshot, 'subtotal', subtotal,
            'gst_amount', tax, 'grand_total', total, 'amount_paid', paid, 'balance_due', total - paid),
        p_user_id
    ) RETURNING * INTO saved;

    FOR item IN
        SELECT *, greatest(0, quantity * unit_price - discount) AS taxable
        FROM jsonb_to_recordset(p_invoice_snapshot->'items')
        AS line(product_id uuid, quantity numeric, unit_price numeric, discount numeric)
        ORDER BY product_id
    LOOP
        INSERT INTO public.invoice_items (
            invoice_id, product_id, quantity, unit_price_snapshot, discount_applied,
            gst_rate_snapshot, taxable_amount, line_total
        ) VALUES (saved.id, item.product_id, item.quantity, item.unit_price, item.discount, 18,
            item.taxable, round(item.taxable + 2 * round(item.taxable * 0.09, 2), 2));

        INSERT INTO public.branch_products (branch_id, product_id, current_stock)
        VALUES (branch, item.product_id, -item.quantity)
        ON CONFLICT (branch_id, product_id) DO UPDATE
            SET current_stock = branch_products.current_stock + EXCLUDED.current_stock;

        INSERT INTO public.stock_movements (
            branch_id, product_id, quantity_change, movement_type, source_ref_id, recorded_by_user_id, recorded_at
        ) VALUES (branch, item.product_id, -item.quantity, 'SALE', saved.id, p_user_id, p_issued_at);
    END LOOP;

    IF paid > 0 THEN
        INSERT INTO public.payments (
            organization_id, invoice_id, payment_date, amount, payment_method, transaction_ref
        ) VALUES (p_organization_id, saved.id, p_issued_at, paid, method, p_transaction_ref);
    END IF;
    RETURN saved;
END;
$$;

REVOKE ALL ON FUNCTION public.commit_pos_invoice(uuid, uuid, uuid, uuid, uuid, timestamptz, jsonb, text)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.commit_pos_invoice(uuid, uuid, uuid, uuid, uuid, timestamptz, jsonb, text)
    TO service_role;
