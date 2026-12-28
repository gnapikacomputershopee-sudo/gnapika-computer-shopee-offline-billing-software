BEGIN;

-- Serialize changes within each shop so a reconnecting reader cannot skip a late commit.
CREATE TABLE public.shop_sync_state (
    organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
    revision bigint NOT NULL DEFAULT 0
);
CREATE TABLE public.shop_sync_records (
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    kind text NOT NULL,
    record_id uuid NOT NULL,
    revision bigint NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    record jsonb,
    PRIMARY KEY (organization_id, kind, record_id),
    UNIQUE (organization_id, revision)
);
ALTER TABLE public.shop_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shop_sync_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shop_sync_state, public.shop_sync_records FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shop_sync_state TO service_role;

CREATE FUNCTION public.capture_shop_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    entry jsonb;
    shop uuid;
    version bigint;
BEGIN
    IF TG_OP = 'UPDATE' AND to_jsonb(NEW) = to_jsonb(OLD) THEN
        RETURN NULL;
    END IF;
    entry := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
    shop := (entry->>'organization_id')::uuid;
    -- An organization deletion also cascades to the entire sync cache.
    IF NOT EXISTS (SELECT 1 FROM public.organizations WHERE id = shop) THEN RETURN NULL; END IF;
    IF TG_OP = 'UPDATE' AND OLD.organization_id <> NEW.organization_id THEN
        RAISE EXCEPTION 'A synced record cannot be moved to a different organization.' USING ERRCODE='22023';
    END IF;
    INSERT INTO public.shop_sync_state(organization_id, revision) VALUES (shop, 1)
    ON CONFLICT (organization_id) DO UPDATE SET revision = public.shop_sync_state.revision + 1
    RETURNING revision INTO version;
    INSERT INTO public.shop_sync_records(organization_id,kind,record_id,revision,record)
    VALUES (shop,TG_TABLE_NAME,(entry->>'id')::uuid,version,CASE WHEN TG_OP='DELETE' THEN NULL ELSE entry END)
    ON CONFLICT (organization_id,kind,record_id)
    DO UPDATE SET revision=excluded.revision,updated_at=now(),record=excluded.record;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.capture_shop_record() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    relation text;
    snapshot text[] := ARRAY[]::text[];
BEGIN
    FOREACH relation IN ARRAY ARRAY['invoices','payments','customers','products','suppliers','purchase_receipts',
        'service_jobs','quotations','staff_attendance','daily_expenses','account_vouchers','stock_transfers']
    LOOP
        EXECUTE format('CREATE TRIGGER sync_shop_record AFTER INSERT OR UPDATE OR DELETE ON public.%I
            FOR EACH ROW EXECUTE FUNCTION public.capture_shop_record()',relation);
        snapshot := array_append(snapshot,format('SELECT organization_id, %L AS kind, id, to_jsonb(t) AS record FROM public.%I t',relation,relation));
    END LOOP;
    EXECUTE 'INSERT INTO public.shop_sync_records(organization_id,kind,record_id,revision,record)
        SELECT organization_id,kind,id,row_number() OVER (PARTITION BY organization_id ORDER BY kind,id),record FROM ('
        || array_to_string(snapshot,' UNION ALL ') || ') AS initial';
    INSERT INTO public.shop_sync_state(organization_id,revision)
    SELECT organization_id,max(revision) FROM public.shop_sync_records GROUP BY organization_id;
END $$;

CREATE FUNCTION public.pull_shop_records(p_device_id uuid,p_token text,p_after bigint DEFAULT 0)
RETURNS TABLE(kind text,record_id uuid,revision bigint,updated_at timestamptz,record jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    shop uuid;
BEGIN
    IF p_token IS NULL OR length(p_token) <> 43 OR p_after IS NULL OR p_after < 0 THEN
        RAISE EXCEPTION 'Invalid sync request' USING ERRCODE='22023';
    END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
    RETURN QUERY SELECT item.kind,item.record_id,item.revision,item.updated_at,item.record
    FROM public.shop_sync_records item WHERE item.organization_id=shop AND item.revision>p_after
    ORDER BY item.revision LIMIT 75;
END $$;
REVOKE ALL ON FUNCTION public.pull_shop_records(uuid,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pull_shop_records(uuid,text,bigint) TO anon, authenticated;

COMMIT;
