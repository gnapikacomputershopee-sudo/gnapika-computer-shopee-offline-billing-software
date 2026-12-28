-- Operational and customer-app records are accessed by scoped Next.js server routes.
DO $$
DECLARE relation text;
BEGIN
  FOREACH relation IN ARRAY ARRAY[
    'organizations','branches','user_profiles','organization_memberships','branch_memberships',
    'customers','customer_addresses','product_categories','products','product_barcodes',
    'branch_products','inventory_balances','stock_movements','stock_transfers','stock_transfer_items',
    'suppliers','purchase_receipts','purchase_receipt_items','invoices','invoice_items','payments',
    'service_jobs','service_status_history','service_job_parts','audit_logs','stored_documents',
    'quotations','staff_attendance','daily_expenses','customer_devices','amc_contracts',
    'crm_leads','crm_activities','customer_service_requests','customer_quotation_requests','service_request_messages'
  ]
  LOOP
    IF to_regclass('public.' || relation) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', relation);
      EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', relation);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', relation);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE fn regprocedure;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN (
      'create_invoice_and_deduct_stock','increment_branch_stock','decrement_branch_stock','process_stock_transfer'
    )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;
