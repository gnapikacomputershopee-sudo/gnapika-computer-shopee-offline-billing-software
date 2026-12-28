BEGIN;
CREATE TABLE public.shop_business_records (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  source text NOT NULL,
  source_label text NOT NULL,
  kind text NOT NULL,
  record_key text NOT NULL,
  record_group text NOT NULL,
  source_revision bigint NOT NULL,
  revision bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  record jsonb,
  search_text text GENERATED ALWAYS AS (record::text || ' ' || source_label) STORED,
  PRIMARY KEY (organization_id,source,kind,record_key),
  UNIQUE (organization_id,revision)
);
CREATE INDEX shop_business_group ON public.shop_business_records(organization_id,record_group,revision DESC) WHERE record IS NOT NULL;
CREATE INDEX shop_business_website_key ON public.shop_business_records(kind,record_key) WHERE source='website';
ALTER TABLE public.shop_business_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.shop_business_records FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shop_business_records TO service_role;

CREATE FUNCTION public.put_business_record(p_shop uuid,p_source text,p_label text,p_kind text,p_key text,p_group text,
    p_source_revision bigint,p_record jsonb)
RETURNS integer LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
  next_revision bigint;
  previous public.shop_business_records%ROWTYPE;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.organizations WHERE id=p_shop) THEN RETURN 0; END IF;
  INSERT INTO public.shop_sync_state(organization_id,revision) VALUES(p_shop,0) ON CONFLICT DO NOTHING;
  PERFORM 1 FROM public.shop_sync_state WHERE organization_id=p_shop FOR UPDATE;
  SELECT * INTO previous FROM public.shop_business_records
  WHERE organization_id=p_shop AND source=p_source AND kind=p_kind AND record_key=p_key;
  IF FOUND AND ((p_source<>'website' AND previous.source_revision>=p_source_revision)
      OR (p_source='website' AND previous.record IS NOT DISTINCT FROM p_record)) THEN RETURN 0; END IF;
  UPDATE public.shop_sync_state SET revision=revision+1 WHERE organization_id=p_shop RETURNING revision INTO next_revision;
  INSERT INTO public.shop_business_records(organization_id,source,source_label,kind,record_key,record_group,source_revision,revision,updated_at,record) VALUES
    (p_shop,p_source,p_label,p_kind,p_key,p_group,p_source_revision,next_revision,now(),p_record)
  ON CONFLICT (organization_id,source,kind,record_key) DO UPDATE SET
    record=excluded.record,source_label=excluded.source_label,record_group=excluded.record_group,
    source_revision=excluded.source_revision,revision=excluded.revision,updated_at=excluded.updated_at;
  RETURN 1;
END $$;
REVOKE ALL ON FUNCTION public.put_business_record(uuid,text,text,text,text,text,bigint,jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.write_website_business_record(p_kind text,p_group text,p_key text,p_parent text,p_foreign_key text,
    p_record jsonb,p_deleted boolean)
RETURNS void LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
DECLARE
  shop uuid;
  old_shop uuid;
  stable_key text;
  fields text[];
BEGIN
  fields:=string_to_array(p_key,',');
  stable_key:= CASE WHEN cardinality(fields)=1 THEN p_record->>fields[1]
      ELSE jsonb_build_array(p_record->>fields[1],p_record->>fields[2])::text END;
  IF p_parent='' THEN
    shop:=(p_record->>'organization_id')::uuid;
  ELSE
    EXECUTE format('SELECT organization_id FROM public.%I WHERE id=$1',p_parent)
      INTO shop USING (p_record->>p_foreign_key)::uuid;
  END IF;
  SELECT organization_id INTO old_shop FROM public.shop_business_records
    WHERE source='website' AND kind=p_kind AND record_key=stable_key AND record IS NOT NULL
    LIMIT 1;
  IF old_shop IS NOT NULL AND (p_deleted OR old_shop IS DISTINCT FROM shop) THEN
    PERFORM public.put_business_record(old_shop,'website','Website',p_kind,stable_key,p_group,0,NULL);
  END IF;
  IF NOT p_deleted AND shop IS NOT NULL THEN
    PERFORM public.put_business_record(shop,'website','Website',p_kind,stable_key,p_group,0,p_record);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.write_website_business_record(text,text,text,text,text,jsonb,boolean) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.capture_website_business_record() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF TG_OP<>'INSERT' AND (TG_OP='DELETE' OR
    EXISTS(SELECT 1 FROM unnest(string_to_array(TG_ARGV[1],',')) AS key WHERE (to_jsonb(OLD)->key) IS DISTINCT FROM (to_jsonb(NEW)->key))) THEN
    PERFORM public.write_website_business_record(TG_TABLE_NAME,TG_ARGV[0],TG_ARGV[1],TG_ARGV[2],TG_ARGV[3],to_jsonb(OLD),true);
  END IF;
  IF TG_OP<>'DELETE' THEN
    PERFORM public.write_website_business_record(TG_TABLE_NAME,TG_ARGV[0],TG_ARGV[1],TG_ARGV[2],TG_ARGV[3],to_jsonb(NEW),false);
  END IF;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.capture_website_business_record() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE configuration record;
BEGIN
  FOR configuration IN SELECT * FROM (VALUES
      ('invoices','sales','id','',''),
      ('invoice_items','sales','id','invoices','invoice_id'),
      ('payments','sales','id','',''),
      ('customers','customers','id','',''),
      ('customer_addresses','customers','address_id','customers','customer_id'),
      ('crm_leads','customers','id','',''),
      ('crm_activities','customers','id','',''),
      ('amc_contracts','customers','id','',''),
      ('customer_devices','customers','id','',''),
      ('products','products','id','',''),
      ('product_barcodes','products','product_id,barcode_value','products','product_id'),
      ('product_categories','products','id','',''),
      ('branch_products','products','id','branches','branch_id'),
      ('inventory_balances','products','branch_id,product_id','branches','branch_id'),
      ('stock_movements','products','id','branches','branch_id'),
      ('stock_transfers','products','id','',''),
      ('stock_transfer_items','products','transfer_id,product_id','stock_transfers','transfer_id'),
      ('suppliers','purchases','id','',''),
      ('purchase_receipts','purchases','id','',''),
      ('purchase_receipt_items','purchases','receipt_id,product_id','purchase_receipts','receipt_id'),
      ('service_jobs','repairs','id','',''),
      ('service_status_history','repairs','id','service_jobs','service_job_id'),
      ('service_job_parts','repairs','id','service_jobs','service_job_id'),
      ('customer_service_requests','repairs','id','',''),
      ('service_request_messages','repairs','id','customer_service_requests','request_id'),
      ('quotations','quotations','id','',''),
      ('customer_quotation_requests','quotations','id','',''),
      ('user_profiles','staff','id','',''),
      ('staff_attendance','staff','id','',''),
      ('daily_expenses','accounts','id','',''),
      ('account_vouchers','accounts','id','',''),
      ('branches','shop','id','',''),
      ('stored_documents','shop','id','','')
    ) AS t(relation,record_group,key,parent,foreign_key)
  LOOP
    EXECUTE format('CREATE TRIGGER sync_business_record AFTER INSERT OR UPDATE OR DELETE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.capture_website_business_record(%L,%L,%L,%L)',
      configuration.relation,configuration.record_group,configuration.key,configuration.parent,configuration.foreign_key);
    EXECUTE format('SELECT public.write_website_business_record(%L,%L,%L,%L,%L,to_jsonb(t),false) FROM public.%I t',
      configuration.relation,configuration.record_group,configuration.key,configuration.parent,
      configuration.foreign_key,configuration.relation);
  END LOOP;
END $$;

CREATE FUNCTION public.push_business_records(p_device_id uuid,p_token text,p_source_id uuid,p_entries jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  device public.desktop_backup_devices%ROWTYPE;
  entry jsonb;
  kind_name text;
  group_name text;
  record_value jsonb;
  processed integer:=0;
BEGIN
  IF p_token IS NULL OR length(p_token)<>43 OR p_source_id IS NULL
      OR jsonb_typeof(p_entries) IS DISTINCT FROM 'array' OR jsonb_array_length(p_entries) NOT BETWEEN 1 AND 30
      OR octet_length(p_entries::text)>9000000 THEN RAISE EXCEPTION 'Invalid business batch' USING ERRCODE='22023'; END IF;
  SELECT * INTO device FROM public.desktop_backup_devices
    WHERE id=p_device_id AND revoked_at IS NULL AND token_hash=sha256(convert_to(p_token,'UTF8'));
  IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p_entries)
  LOOP
    kind_name:=entry->>'kind';
    record_value:=nullif(entry->'record','null'::jsonb);
    group_name:=CASE
      WHEN kind_name IN ('invoices','d_bills') OR (kind_name='payment_records' AND record_value->>'purchase_id' IS NULL) THEN 'sales'
      WHEN kind_name='customers' THEN 'customers'
      WHEN kind_name IN ('products','stock_serials','stock_movements') THEN 'products'
      WHEN kind_name IN ('suppliers','purchase_bills','receipts','payment_records') THEN 'purchases'
      WHEN kind_name IN ('service_details','service_history') OR (kind_name='directory' AND record_value->>'kind' IS DISTINCT FROM 'quotations') THEN 'repairs'
      WHEN kind_name IN ('directory','quotation_details') THEN 'quotations'
      WHEN kind_name IN ('staff','staff_attendance') THEN 'staff'
      WHEN kind_name IN ('expenses','postings') THEN 'accounts'
    END;
    IF group_name IS NULL OR coalesce(length(entry->>'record_key'),0) NOT BETWEEN 1 AND 240
       OR coalesce((entry->>'revision')::bigint,0)<1 OR (record_value IS NOT NULL AND jsonb_typeof(record_value)<>'object') THEN
      RAISE EXCEPTION 'Invalid shop record' USING ERRCODE='22023';
    END IF;
    PERFORM public.put_business_record(device.organization_id,p_source_id::text,device.label,kind_name,entry->>'record_key',
      group_name,(entry->>'revision')::bigint,record_value);
    processed:=processed+1;
  END LOOP;
  RETURN processed;
END $$;
REVOKE ALL ON FUNCTION public.push_business_records(uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.push_business_records(uuid,text,uuid,jsonb) TO anon, authenticated;

CREATE FUNCTION public.pull_business_records(p_device_id uuid,p_token text,p_after bigint DEFAULT 0)
RETURNS TABLE(source text,source_label text,kind text,record_key text,record_group text,revision bigint,updated_at timestamptz,record jsonb)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE shop uuid;
BEGIN
  IF p_token IS NULL OR length(p_token)<>43 OR p_after IS NULL OR p_after<0 THEN
    RAISE EXCEPTION 'Invalid sync request' USING ERRCODE='22023';
  END IF;
  SELECT d.organization_id INTO shop FROM public.desktop_backup_devices d
    WHERE d.id=p_device_id AND d.revoked_at IS NULL AND d.token_hash=sha256(convert_to(p_token,'UTF8'));
  IF NOT FOUND THEN RAISE EXCEPTION 'Device access denied' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT r.source,r.source_label,r.kind,r.record_key,r.record_group,r.revision,r.updated_at,r.record
    FROM public.shop_business_records r WHERE r.organization_id=shop AND r.revision>p_after
    ORDER BY r.revision LIMIT 40;
END $$;
REVOKE ALL ON FUNCTION public.pull_business_records(uuid,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pull_business_records(uuid,text,bigint) TO anon, authenticated;
COMMIT;
