BEGIN;

CREATE VIEW public.shared_stock_origins AS
SELECT b.organization_id,bp.product_id,bp.branch_id,'website'::text AS source,bp.current_stock AS quantity
FROM public.branch_products bp
JOIN public.branches b ON b.id=bp.branch_id
JOIN public.products p ON p.id=bp.product_id AND p.organization_id=b.organization_id
UNION ALL
SELECT r.organization_id,p.id,NULL::uuid,r.source,(r.record->>'stock')::numeric
FROM public.shop_business_records r
LEFT JOIN public.desktop_catalog_links l ON l.organization_id=r.organization_id AND l.kind='products'
    AND l.source_id::text=r.source AND l.local_id::text=r.record_key
JOIN public.products p ON p.organization_id=r.organization_id AND (p.id=l.cloud_id OR (l.cloud_id IS NULL AND p.id::text=r.record_key))
WHERE r.source<>'website' AND r.kind='products' AND jsonb_typeof(r.record->'stock')='number';

CREATE VIEW public.shared_inventory AS
SELECT p.organization_id,p.id,p.id AS product_id,NULL::uuid AS branch_id,coalesce(sum(o.quantity),0)::numeric AS current_stock,
    p.name,p.sku,c.name AS category_name,'All locations'::text AS branch_name
FROM public.products p LEFT JOIN public.shared_stock_origins o ON o.organization_id=p.organization_id AND o.product_id=p.id
LEFT JOIN public.product_categories c ON c.organization_id=p.organization_id AND c.id=p.category_id
GROUP BY p.organization_id,p.id,p.name,p.sku,c.name
UNION ALL
SELECT b.organization_id,bp.id,p.id,b.id,bp.current_stock,p.name,p.sku,c.name,b.name
FROM public.branch_products bp JOIN public.branches b ON b.id=bp.branch_id
JOIN public.products p ON p.id=bp.product_id AND p.organization_id=b.organization_id
LEFT JOIN public.product_categories c ON c.organization_id=p.organization_id AND c.id=p.category_id;

CREATE FUNCTION public.refresh_shared_catalog_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    INSERT INTO public.shop_sync_state(organization_id,revision) VALUES(NEW.organization_id,1)
    ON CONFLICT(organization_id) DO UPDATE SET revision=public.shop_sync_state.revision+1;
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.refresh_shared_catalog_link() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER refresh_shared_catalog_link AFTER INSERT OR UPDATE OF cloud_id ON public.desktop_catalog_links
FOR EACH ROW EXECUTE FUNCTION public.refresh_shared_catalog_link();

ALTER TABLE public.account_vouchers ADD COLUMN edit_version bigint NOT NULL DEFAULT 1;
CREATE TABLE public.shared_finance_requests(
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    input jsonb NOT NULL,
    result bigint NOT NULL,
    PRIMARY KEY(organization_id,request_id)
);
ALTER TABLE public.shared_finance_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shared_finance_requests FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.save_shared_voucher(p_org uuid,p_actor uuid,p_request uuid,p_voucher jsonb)
RETURNS bigint LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
    cached public.shared_finance_requests%ROWTYPE;
    id_value uuid:=(p_voucher->>'id')::uuid;
    basis bigint:=(p_voucher->>'edit_version')::bigint;
    amount_value numeric:=(p_voucher->>'amount')::numeric;
    next_version bigint;
BEGIN
    IF p_org IS NULL OR p_request IS NULL OR id_value IS NULL OR basis IS NULL OR basis<0 OR amount_value IS NULL
       OR amount_value<=0 OR amount_value>10000000000 OR scale(amount_value)>2 THEN
        RAISE EXCEPTION 'Invalid voucher' USING ERRCODE='22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(id_value::text,621));
    SELECT * INTO cached FROM public.shared_finance_requests WHERE organization_id=p_org AND request_id=p_request;
    IF FOUND THEN
        IF cached.input IS DISTINCT FROM p_voucher THEN RAISE EXCEPTION 'Voucher request already used' USING ERRCODE='23505'; END IF;
        RETURN cached.result;
    END IF;
    IF basis=0 THEN
        INSERT INTO public.account_vouchers(id,organization_id,recorded_by,voucher_date,kind,memo,debit_account,credit_account,amount)
        VALUES(id_value,p_org,p_actor,(p_voucher->>'voucher_date')::date,p_voucher->>'kind',p_voucher->>'memo',
            p_voucher->>'debit_account',p_voucher->>'credit_account',amount_value)
        ON CONFLICT(id) DO NOTHING RETURNING edit_version INTO next_version;
    ELSE
        UPDATE public.account_vouchers SET voucher_date=(p_voucher->>'voucher_date')::date,kind=p_voucher->>'kind',
            memo=p_voucher->>'memo',debit_account=p_voucher->>'debit_account',credit_account=p_voucher->>'credit_account',
            amount=amount_value,edit_version=edit_version+1
        WHERE id=id_value AND organization_id=p_org AND edit_version=basis RETURNING edit_version INTO next_version;
    END IF;
    IF next_version IS NULL THEN RAISE EXCEPTION 'Voucher has changed. Reload and retry.' USING ERRCODE='23505'; END IF;
    INSERT INTO public.shared_finance_requests VALUES(p_org,p_request,p_voucher,next_version);
    RETURN next_version;
END $$;
REVOKE ALL ON FUNCTION public.save_shared_voucher(uuid,uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.save_shared_voucher(uuid,uuid,uuid,jsonb) TO service_role;

CREATE FUNCTION public.save_desktop_voucher(p_device_id uuid,p_token text,p_request uuid,p_voucher jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE shop uuid;
BEGIN
    IF p_token IS NULL OR length(p_token)<>43 THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
    RETURN public.save_shared_voucher(shop,NULL,p_request,p_voucher);
END $$;
REVOKE ALL ON FUNCTION public.save_desktop_voucher(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_desktop_voucher(uuid,text,uuid,jsonb) TO anon,authenticated;

CREATE FUNCTION public.adjust_shared_stock(p_org uuid,p_actor uuid,p_request uuid,p_product uuid,p_branch uuid,p_delta numeric)
RETURNS numeric LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
    branch uuid:=p_branch;
    old_request public.stock_movements%ROWTYPE;
    quantity numeric;
BEGIN
    IF p_request IS NULL OR p_product IS NULL OR p_delta IS NULL OR p_delta=0 OR abs(p_delta)>1000000 OR scale(p_delta)>3 THEN
        RAISE EXCEPTION 'Enter a signed stock adjustment' USING ERRCODE='22023';
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.products WHERE id=p_product AND organization_id=p_org) THEN
        RAISE EXCEPTION 'Unknown item' USING ERRCODE='22023';
    END IF;
    IF branch IS NULL THEN
        SELECT id INTO branch FROM public.branches WHERE organization_id=p_org ORDER BY created_at,id LIMIT 1;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM public.branches WHERE id=branch AND organization_id=p_org) THEN
        RAISE EXCEPTION 'Choose a branch from this shop' USING ERRCODE='22023';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(p_request::text,622));
    SELECT * INTO old_request FROM public.stock_movements WHERE id=p_request;
    IF FOUND THEN
        IF old_request.product_id<>p_product OR old_request.branch_id<>branch OR old_request.quantity_change<>p_delta
            OR old_request.movement_type<>'ADJUSTMENT' THEN
            RAISE EXCEPTION 'Stock request already used' USING ERRCODE='23505';
        END IF;
    ELSE
        PERFORM public.increment_branch_stock(branch,p_product,p_delta);
        INSERT INTO public.stock_movements(id,branch_id,product_id,quantity_change,movement_type,recorded_by_user_id)
        VALUES(p_request,branch,p_product,p_delta,'ADJUSTMENT',p_actor);
    END IF;
    SELECT current_stock INTO quantity FROM public.shared_inventory WHERE organization_id=p_org AND product_id=p_product AND branch_id IS NULL;
    RETURN quantity;
END $$;
REVOKE ALL ON FUNCTION public.adjust_shared_stock(uuid,uuid,uuid,uuid,uuid,numeric) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.adjust_shared_stock(uuid,uuid,uuid,uuid,uuid,numeric) TO service_role;

CREATE VIEW public.shared_account_postings AS
SELECT organization_id,posted_on,kind,source_id::text AS source_id,reference,account,debit,credit,'website'::text AS source
FROM public.account_postings
UNION ALL
SELECT r.organization_id,(r.record->>'date')::date,r.record->>'kind',r.source||':'||r.record_key,
    nullif(r.record->>'memo',''),CASE line.account WHEN 'GST' THEN 'GST_OUT' WHEN 'INPUT_GST' THEN 'GST_IN' ELSE line.account END,
    line.debit/100,line.credit/100,r.source
FROM public.shop_business_records r
CROSS JOIN LATERAL (VALUES (r.record->>'debit',(r.record->>'amount')::numeric,0::numeric),
    (r.record->>'credit',0::numeric,(r.record->>'amount')::numeric)) line(account,debit,credit)
WHERE r.source<>'website' AND r.kind='postings' AND r.record IS NOT NULL;

CREATE FUNCTION public.shared_trial_balance(p_organization uuid,p_from date,p_to date)
RETURNS TABLE(account text,opening numeric,debit numeric,credit numeric,closing numeric)
LANGUAGE sql STABLE SET search_path=public,pg_temp AS $$
    SELECT p.account,coalesce(sum(p.debit-p.credit) FILTER(WHERE p.posted_on<p_from),0),
        coalesce(sum(p.debit) FILTER(WHERE p.posted_on>=p_from),0),coalesce(sum(p.credit) FILTER(WHERE p.posted_on>=p_from),0),
        sum(p.debit-p.credit)
    FROM public.shared_account_postings p WHERE p.organization_id=p_organization AND p.posted_on<=p_to
    GROUP BY p.account ORDER BY p.account
$$;
REVOKE ALL ON FUNCTION public.shared_trial_balance(uuid,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shared_trial_balance(uuid,date,date) TO service_role;
REVOKE ALL ON public.shared_stock_origins,public.shared_inventory,public.shared_account_postings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.shared_inventory,public.shared_account_postings TO service_role;

CREATE FUNCTION public.pull_shared_finance(p_device_id uuid,p_token text,p_source uuid,p_revision bigint,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
    shop uuid;
    revision bigint;
    rows jsonb;
BEGIN
    IF p_token IS NULL OR length(p_token)<>43 OR p_source IS NULL OR p_offset IS NULL OR p_offset<0 THEN
        RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501';
    END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
    SELECT coalesce((SELECT s.revision FROM public.shop_sync_state s WHERE s.organization_id=shop),0) INTO revision;
    IF p_revision=revision AND p_offset=0 THEN RETURN jsonb_build_object('revision',revision,'unchanged',true); END IF;
    IF p_offset>0 AND p_revision<>revision THEN RETURN jsonb_build_object('revision',revision,'restart',true); END IF;
    SELECT coalesce(jsonb_agg(value ORDER BY kind,key),'[]') INTO rows FROM (
        SELECT * FROM (
            SELECT 'stock' AS kind,lower(i.sku) AS key,jsonb_build_object('kind','stock','sku',i.sku,'id',i.product_id,
                'other',coalesce(sum(o.quantity) FILTER(WHERE o.source<>p_source::text),0)) AS value
            FROM public.shared_inventory i LEFT JOIN public.shared_stock_origins o
              ON o.organization_id=i.organization_id AND o.product_id=i.product_id
            WHERE i.organization_id=shop AND i.branch_id IS NULL GROUP BY i.product_id,i.sku
            UNION ALL
            SELECT 'posting',p.source_id||':'||p.kind||':'||p.account||':'||(p.debit>0)::text,jsonb_build_object(
                'kind','posting','id',p.source_id,'date',p.posted_on,'type',p.kind,'reference',p.reference,'account',p.account,
                'debit',p.debit*100,'credit',p.credit*100)
            FROM public.shared_account_postings p WHERE p.organization_id=shop AND p.source<>p_source::text
            UNION ALL
            SELECT 'voucher',v.id::text,to_jsonb(v)-'organization_id'-'recorded_by'||jsonb_build_object('kind','voucher','type',v.kind)
            FROM public.account_vouchers v WHERE v.organization_id=shop
        ) records ORDER BY kind,key OFFSET p_offset LIMIT 300
    ) page;
    RETURN jsonb_build_object('revision',revision,'rows',rows);
END $$;
REVOKE ALL ON FUNCTION public.pull_shared_finance(uuid,text,uuid,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pull_shared_finance(uuid,text,uuid,bigint,integer) TO anon,authenticated;
COMMIT;
