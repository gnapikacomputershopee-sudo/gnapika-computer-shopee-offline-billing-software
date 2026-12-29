-- Private Cloudflare R2 file metadata & object key registry.
-- Designed to apply cleanly on top of migrations 001..020 (with or without 021_shared_stock_accounts.sql).
-- Preserves existing desktop_backup_snapshots rows and save_desktop_backup RPC during transition.

BEGIN;

CREATE TABLE IF NOT EXISTS public.file_objects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    category text NOT NULL CHECK (
        category IN (
            'invoice_pdf',
            'purchase_attachment',
            'repair_attachment',
            'desktop_backup',
            'customer_request_attachment'
        )
    ),
    entity_type text NOT NULL CHECK (
        entity_type IN (
            'invoice',
            'purchase_receipt',
            'service_job',
            'desktop_backup_device',
            'customer_request'
        )
    ),
    entity_id text NOT NULL CHECK (length(trim(entity_id)) BETWEEN 1 AND 128),
    device_id uuid REFERENCES public.desktop_backup_devices(id) ON DELETE SET NULL,
    idempotency_key text NOT NULL CHECK (length(trim(idempotency_key)) BETWEEN 1 AND 160),
    bucket text NOT NULL CHECK (length(trim(bucket)) BETWEEN 1 AND 128),
    object_key text NOT NULL UNIQUE CHECK (length(trim(object_key)) BETWEEN 1 AND 512),
    original_filename text NOT NULL CHECK (length(trim(original_filename)) BETWEEN 1 AND 240),
    mime_type text NOT NULL CHECK (length(trim(mime_type)) BETWEEN 1 AND 120),
    size_bytes bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 67108864),
    sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    storage_backend text NOT NULL DEFAULT 'cloudflare_r2' CHECK (
        storage_backend IN ('cloudflare_r2', 'supabase_legacy', 'local_fallback')
    ),
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'deleted')),
    backup_version bigint CHECK (backup_version IS NULL OR backup_version >= 0),
    uploaded_by uuid REFERENCES public.user_profiles(id) ON DELETE SET NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    verified_at timestamptz,
    deleted_at timestamptz,
    UNIQUE (organization_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS file_objects_entity_idx
    ON public.file_objects (organization_id, entity_type, entity_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS file_objects_category_idx
    ON public.file_objects (organization_id, category, status, created_at DESC);

CREATE INDEX IF NOT EXISTS file_objects_backup_version_idx
    ON public.file_objects (device_id, backup_version DESC)
    WHERE category = 'desktop_backup' AND status = 'ready';

ALTER TABLE public.file_objects ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.file_objects FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.file_objects TO service_role;

-- Server-only helper to verify an existing desktop backup pairing token without exposing
-- token_hash or granting anonymous access to desktop_backup_devices.
CREATE OR REPLACE FUNCTION public.verify_desktop_device(p_device_id uuid, p_token text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    matched_org uuid;
BEGIN
    IF p_device_id IS NULL OR p_token IS NULL OR length(p_token) <> 43 THEN
        RAISE EXCEPTION 'Desktop backup access denied' USING ERRCODE = '42501';
    END IF;

    SELECT organization_id
      INTO matched_org
      FROM public.desktop_backup_devices
     WHERE id = p_device_id
       AND revoked_at IS NULL
       AND token_hash = sha256(convert_to(p_token, 'UTF8'));

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Desktop backup access denied' USING ERRCODE = '42501';
    END IF;

    RETURN matched_org;
END $$;

REVOKE ALL ON FUNCTION public.verify_desktop_device(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_desktop_device(uuid, text) TO service_role;

COMMIT;
