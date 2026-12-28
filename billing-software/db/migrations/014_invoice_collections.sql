CREATE FUNCTION public.collect_invoice_payment(
    p_payment_id uuid, p_invoice_id uuid, p_organization_id uuid, p_requested_amount numeric,
    p_payment_method text, p_transaction_ref text, p_payment_date timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
DECLARE
    bill public.invoices;
    entry public.payments;
    amount numeric(15,2);
    was_new boolean := false;
BEGIN
    SELECT * INTO bill FROM public.invoices
    WHERE id = p_invoice_id AND organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found.' USING ERRCODE = 'P0002'; END IF;

    SELECT * INTO entry FROM public.payments WHERE id = p_payment_id;
    IF FOUND THEN
        IF entry.invoice_id IS DISTINCT FROM bill.id OR entry.organization_id <> p_organization_id THEN
            RAISE EXCEPTION 'Payment ID is already in use.' USING ERRCODE = '23505';
        END IF;
    ELSE
        IF bill.balance_due <= 0 THEN
            RAISE EXCEPTION 'This invoice is already paid.' USING ERRCODE = '22023';
        END IF;
        amount := least(bill.balance_due, round(p_requested_amount, 2));
        IF amount <= 0 THEN RAISE EXCEPTION 'Enter a positive payment amount.' USING ERRCODE = '22023'; END IF;
        INSERT INTO public.payments (id, organization_id, invoice_id, payment_date, amount, payment_method, transaction_ref)
        VALUES (p_payment_id, p_organization_id, bill.id, coalesce(p_payment_date, now()), amount,
            coalesce(p_payment_method, bill.payment_method, 'Cash'), p_transaction_ref)
        RETURNING * INTO entry;
        UPDATE public.invoices SET amount_paid = amount_paid + amount, balance_due = balance_due - amount
        WHERE id = bill.id RETURNING * INTO bill;
        was_new := true;
    END IF;

    RETURN jsonb_build_object(
        'invoice', to_jsonb(bill) || jsonb_build_object('customers',
            (SELECT to_jsonb(selected) FROM (
                SELECT id, customer_name, phone_number, email, address, gstin
                FROM public.customers WHERE id = bill.customer_id
            ) selected)),
        'payments', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY payment_date,id)
            FROM public.payments p WHERE invoice_id = bill.id AND organization_id = p_organization_id), '[]'::jsonb),
        'amount', entry.amount,
        'new_amount_paid', bill.amount_paid,
        'new_balance_due', bill.balance_due,
        'created', was_new
    );
END $$;
REVOKE ALL ON FUNCTION public.collect_invoice_payment(uuid, uuid, uuid, numeric, text, text, timestamptz)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.collect_invoice_payment(uuid, uuid, uuid, numeric, text, text, timestamptz)
    TO service_role;
