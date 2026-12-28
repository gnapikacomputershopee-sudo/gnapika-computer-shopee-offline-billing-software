BEGIN;
CREATE TABLE public.desktop_synced_invoices (
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    invoice_number text NOT NULL CHECK (length(invoice_number) BETWEEN 1 AND 100),
    bill_date date NOT NULL,
    customer_name text NOT NULL,
    search_text text NOT NULL,
    total_paise bigint NOT NULL CHECK (total_paise >= 0),
    paid_paise bigint NOT NULL CHECK (paid_paise BETWEEN 0 AND total_paise),
    revision bigint NOT NULL CHECK (revision > 0),
    invoice jsonb NOT NULL,
    payments jsonb NOT NULL,
    PRIMARY KEY (organization_id, source_id, invoice_id)
);
CREATE INDEX desktop_synced_invoice_date ON public.desktop_synced_invoices(organization_id,bill_date DESC,invoice_id);
ALTER TABLE public.desktop_synced_invoices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.desktop_synced_invoices FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.desktop_synced_invoices TO service_role;

CREATE FUNCTION public.push_desktop_sales(p_device_id uuid,p_token text,p_source_id uuid,p_sales jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    shop uuid;
    entry jsonb;
    sent integer := 0;
    changed integer;
BEGIN
    IF p_token IS NULL OR length(p_token) <> 43 OR p_source_id IS NULL
        OR jsonb_typeof(p_sales) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'Invalid desktop sales batch' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(p_sales) NOT BETWEEN 1 AND 16 OR octet_length(p_sales::text) > 5000000 THEN
        RAISE EXCEPTION 'Desktop sales batch exceeds its limit' USING ERRCODE='22023';
    END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;

    FOR entry IN SELECT value FROM jsonb_array_elements(p_sales)
    LOOP
        IF jsonb_typeof(entry->'invoice') IS DISTINCT FROM 'object'
            OR jsonb_typeof(entry->'payments') IS DISTINCT FROM 'array' THEN
            RAISE EXCEPTION 'Invalid desktop invoice or payment list' USING ERRCODE='22023';
        END IF;
        INSERT INTO public.desktop_synced_invoices
            (organization_id,source_id,invoice_id,invoice_number,bill_date,customer_name,search_text,total_paise,paid_paise,revision,invoice,payments)
        VALUES (shop,p_source_id,(entry->'invoice'->>'id')::uuid,entry->'invoice'->>'number',
            (entry->'invoice'->>'date')::date,entry->'invoice'->>'customer',
            concat_ws(' ',entry->'invoice'->>'number',entry->'invoice'->>'customer',
                entry->'invoice'->>'phone',entry->'invoice'->>'billReference'),
            (entry->'invoice'->>'total')::bigint,(entry->'invoice'->>'paid')::bigint,
            (entry->>'revision')::bigint,entry->'invoice',entry->'payments')
        ON CONFLICT (organization_id,source_id,invoice_id) DO UPDATE SET
            paid_paise=excluded.paid_paise,revision=excluded.revision,invoice=excluded.invoice,payments=excluded.payments,
            bill_date=excluded.bill_date,invoice_number=excluded.invoice_number,customer_name=excluded.customer_name,
            search_text=excluded.search_text,total_paise=excluded.total_paise
        WHERE public.desktop_synced_invoices.revision < excluded.revision;
        GET DIAGNOSTICS changed=ROW_COUNT;
        sent:=sent+changed;
    END LOOP;

    IF sent>0 THEN
        INSERT INTO public.shop_sync_state(organization_id,revision) VALUES (shop,1)
        ON CONFLICT (organization_id) DO UPDATE SET revision=public.shop_sync_state.revision+1;
    END IF;
    RETURN sent;
END $$;
REVOKE ALL ON FUNCTION public.push_desktop_sales(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_desktop_sales(uuid,text,uuid,jsonb) TO anon, authenticated;
COMMIT;
