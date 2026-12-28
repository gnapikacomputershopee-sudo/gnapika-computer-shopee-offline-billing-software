BEGIN;
ALTER TABLE public.customers ADD COLUMN desktop_company text;
ALTER TABLE public.products ADD COLUMN catalog_details jsonb NOT NULL DEFAULT '{}';
CREATE TABLE public.desktop_catalog_links (
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    source_id uuid NOT NULL,
    kind text NOT NULL CHECK (kind IN ('customers','products')),
    local_id uuid NOT NULL,
    cloud_id uuid NOT NULL,
    local_revision bigint NOT NULL,
    PRIMARY KEY (organization_id,source_id,kind,local_id)
);
ALTER TABLE public.desktop_catalog_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.desktop_catalog_links FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.catalog_phone(value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
    SELECT regexp_replace(regexp_replace(lower(coalesce(value,'')), '[[:space:]().+-]', '', 'g'),
        '^(91|0)([0-9]{10})$', '\2')
$$;

-- Reflect native website barcode/category changes in the same product change feed.
CREATE FUNCTION public.refresh_catalog_product(p_id uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path=public,pg_temp AS $$
    UPDATE public.products p SET catalog_details = jsonb_set(jsonb_set(p.catalog_details,'{barcode}',
        coalesce((SELECT to_jsonb(b.barcode_value) FROM public.product_barcodes b WHERE b.product_id=p.id LIMIT 1),'null')),
        '{category}',coalesce((SELECT to_jsonb(c.name) FROM public.product_categories c WHERE c.id=p.category_id),'""'))
    WHERE p.id=p_id
$$;
REVOKE ALL ON FUNCTION public.refresh_catalog_product(uuid) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.capture_catalog_barcode() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
    PERFORM public.refresh_catalog_product(CASE WHEN TG_OP='DELETE' THEN OLD.product_id ELSE NEW.product_id END);
    RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.capture_catalog_barcode() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER capture_catalog_barcode AFTER INSERT OR UPDATE OR DELETE ON public.product_barcodes
FOR EACH ROW EXECUTE FUNCTION public.capture_catalog_barcode();
SELECT public.refresh_catalog_product(p.id) FROM public.products p;

CREATE FUNCTION public.push_desktop_catalog(p_device_id uuid,p_token text,p_source_id uuid,p_entries jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
    shop uuid;
    entry jsonb;
    fields jsonb;
    answers jsonb := '[]';
    object_kind text;
    local_key uuid;
    remote_key uuid;
    category_key uuid;
    branch_key uuid;
    linked boolean;
    matching uuid[];
    version bigint;
    seen bigint;
    phone text;
    alternate text;
    barcode text;
    category text;
    item_code text;
BEGIN
    IF p_token IS NULL OR length(p_token)<>43 OR p_source_id IS NULL OR jsonb_typeof(p_entries) IS DISTINCT FROM 'array'
        OR jsonb_array_length(p_entries) NOT BETWEEN 1 AND 25 OR octet_length(p_entries::text)>300000 THEN
        RAISE EXCEPTION 'Invalid desktop catalog batch' USING ERRCODE='22023';
    END IF;
    SELECT organization_id INTO shop FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended(shop::text, 719));
    FOR entry IN SELECT value FROM jsonb_array_elements(p_entries)
    LOOP
        object_kind:=entry->>'kind';
        local_key:=(entry->>'id')::uuid;
        seen:=(entry->>'revision')::bigint;
        fields:=entry->'fields';
        IF object_kind IS NULL OR object_kind NOT IN ('customers','products') OR local_key IS NULL
            OR seen IS NULL OR seen<1 OR jsonb_typeof(fields) IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'Invalid desktop catalog record' USING ERRCODE='22023';
        END IF;
        SELECT cloud_id,local_revision INTO remote_key,version FROM public.desktop_catalog_links
        WHERE organization_id=shop AND source_id=p_source_id AND kind=object_kind AND local_id=local_key;
        linked:=FOUND;
        IF linked AND version>=seen THEN
            answers:=answers||jsonb_build_array(jsonb_build_object('kind',object_kind,'id',local_key,'cloudId',remote_key,'revision',seen));
            CONTINUE;
        END IF;
        IF NOT linked AND entry->>'cloudId' IS NOT NULL THEN
            remote_key:=(entry->>'cloudId')::uuid;
            linked:=true;
        END IF;
        BEGIN
            IF object_kind='customers' THEN
                phone:=nullif(fields->>'phone','');
                alternate:=nullif(fields->>'altPhone','');
                IF NOT linked THEN
                    SELECT array_agg(id) INTO matching FROM public.customers c WHERE c.organization_id=shop AND
                        (c.id=local_key OR (coalesce(phone,alternate) IS NOT NULL AND
                          (nullif(public.catalog_phone(c.phone_number),'') IN (public.catalog_phone(phone),public.catalog_phone(alternate)) OR
                           nullif(public.catalog_phone(c.alt_phone_number),'') IN (public.catalog_phone(phone),public.catalog_phone(alternate)))) OR
                         (nullif(fields->>'email','') IS NOT NULL AND lower(c.email)=lower(fields->>'email')));
                    IF cardinality(matching)>1 THEN RAISE EXCEPTION 'Multiple customers match' USING ERRCODE='23505'; END IF;
                    remote_key:=matching[1];
                END IF;
                IF remote_key IS NULL THEN
                    INSERT INTO public.customers(id,organization_id,customer_name,phone_number,alt_phone_number,email,address,gstin,
                        desktop_company,customer_type,primary_contact_person,crm_notes,credit_limit,credit_period_days)
                    VALUES (local_key,shop,fields->>'name',phone,alternate,nullif(fields->>'email',''),nullif(fields->>'address',''),
                        nullif(fields->>'gstin',''),nullif(fields->>'company',''),nullif(fields->>'type',''),nullif(fields->>'contact',''),
                        nullif(fields->>'notes',''),(fields->>'creditLimit')::numeric/100,(fields->>'creditDays')::int)
                    RETURNING id INTO remote_key;
                ELSE
                    UPDATE public.customers SET
                        customer_name=CASE WHEN linked THEN fields->>'name' ELSE customer_name END,
                        phone_number=CASE WHEN linked THEN phone ELSE coalesce(phone_number,phone) END,
                        alt_phone_number=CASE WHEN linked THEN alternate ELSE coalesce(alt_phone_number,alternate) END,
                        email=coalesce(CASE WHEN NOT linked THEN nullif(email,'') END,nullif(fields->>'email','')),
                        address=coalesce(CASE WHEN NOT linked THEN nullif(address,'') END,nullif(fields->>'address','')),
                        gstin=coalesce(CASE WHEN NOT linked THEN nullif(gstin,'') END,nullif(fields->>'gstin','')),
                        desktop_company=coalesce(CASE WHEN NOT linked THEN desktop_company END,nullif(fields->>'company','')),
                        customer_type=coalesce(CASE WHEN NOT linked THEN customer_type END,nullif(fields->>'type','')),
                        primary_contact_person=coalesce(CASE WHEN NOT linked THEN primary_contact_person END,nullif(fields->>'contact','')),
                        crm_notes=coalesce(CASE WHEN NOT linked THEN crm_notes END,nullif(fields->>'notes','')),
                        credit_limit=coalesce(CASE WHEN NOT linked THEN nullif(credit_limit,0) END,(fields->>'creditLimit')::numeric/100),
                        credit_period_days=coalesce(CASE WHEN NOT linked THEN nullif(credit_period_days,0) END,(fields->>'creditDays')::int)
                    WHERE organization_id=shop AND id=remote_key;
                    IF NOT FOUND THEN RAISE EXCEPTION 'Linked customer was removed' USING ERRCODE='23505'; END IF;
                END IF;
            ELSE
                item_code:=fields->>'sku';
                barcode:=nullif(fields->>'barcode','');
                category:=nullif(fields->>'category','');
                category_key:=NULL;
                IF NOT linked THEN
                    SELECT array_agg(p.id) INTO matching FROM public.products p WHERE p.organization_id=shop AND
                        (p.id=local_key OR lower(p.sku)=lower(item_code) OR EXISTS
                           (SELECT 1 FROM public.product_barcodes b WHERE b.product_id=p.id AND lower(b.barcode_value)=lower(barcode)));
                    IF cardinality(matching)>1 THEN RAISE EXCEPTION 'Multiple products match' USING ERRCODE='23505'; END IF;
                    remote_key:=matching[1];
                END IF;
                IF category IS NOT NULL THEN
                    INSERT INTO public.product_categories(organization_id,name) VALUES(shop,category)
                    ON CONFLICT (organization_id,name) DO NOTHING;
                    SELECT id INTO category_key FROM public.product_categories WHERE organization_id=shop AND name=category;
                END IF;
                fields:=fields-ARRAY['id','name','description','sku','barcode','category','stock'];
                IF remote_key IS NULL THEN
                    INSERT INTO public.products(id,organization_id,name,sku,description,category_id,catalog_details)
                    VALUES(local_key,shop,entry->'fields'->>'name',item_code,nullif(entry->'fields'->>'description',''),category_key,fields)
                    RETURNING id INTO remote_key;
                ELSE
                    UPDATE public.products SET
                        name=CASE WHEN linked THEN entry->'fields'->>'name' ELSE name END,
                        sku=CASE WHEN linked THEN item_code ELSE products.sku END,
                        description=coalesce(CASE WHEN NOT linked THEN nullif(description,'') END,nullif(entry->'fields'->>'description','')),
                        category_id=coalesce(CASE WHEN NOT linked THEN category_id END,category_key),
                        catalog_details=CASE WHEN linked THEN catalog_details||fields ELSE fields||catalog_details END
                    WHERE organization_id=shop AND id=remote_key;
                    IF NOT FOUND THEN RAISE EXCEPTION 'Linked product was removed' USING ERRCODE='23505'; END IF;
                END IF;
                IF linked THEN
                    IF barcode IS NULL THEN DELETE FROM public.product_barcodes WHERE product_id=remote_key;
                    ELSE
                        UPDATE public.product_barcodes SET barcode_value=barcode WHERE product_id=remote_key AND barcode_value<>barcode;
                    END IF;
                END IF;
                IF barcode IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.product_barcodes WHERE product_id=remote_key) THEN
                    INSERT INTO public.product_barcodes(product_id,barcode_value,barcode_type) VALUES(remote_key,barcode,'CODE128');
                END IF;
                PERFORM public.refresh_catalog_product(remote_key);
                SELECT id INTO branch_key FROM public.branches WHERE organization_id=shop ORDER BY id LIMIT 1;
                IF branch_key IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.branch_products WHERE product_id=remote_key) THEN
                    INSERT INTO public.branch_products(branch_id,product_id,current_stock) VALUES(branch_key,remote_key,0)
                    ON CONFLICT (branch_id,product_id) DO NOTHING;
                END IF;
            END IF;
            INSERT INTO public.desktop_catalog_links VALUES (shop,p_source_id,object_kind,local_key,remote_key,seen)
            ON CONFLICT (organization_id,source_id,kind,local_id) DO UPDATE SET local_revision=excluded.local_revision;
            answers:=answers||jsonb_build_array(jsonb_build_object('kind',object_kind,'id',local_key,'cloudId',remote_key,'revision',seen));
        EXCEPTION WHEN unique_violation OR data_exception OR check_violation OR not_null_violation THEN
            answers:=answers||jsonb_build_array(jsonb_build_object('kind',object_kind,'id',local_key,'revision',seen,'conflict',true));
        END;
    END LOOP;
    RETURN answers;
END $$;
REVOKE ALL ON FUNCTION public.push_desktop_catalog(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_desktop_catalog(uuid,text,uuid,jsonb) TO anon, authenticated;
COMMIT;
