CREATE TABLE public.desktop_backup_devices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
    label text NOT NULL CHECK (length(trim(label)) BETWEEN 1 AND 80),
    token_hash bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    last_backup_at timestamptz,
    last_version bigint NOT NULL DEFAULT -1,
    revoked_at timestamptz
);
CREATE TABLE public.desktop_backup_snapshots (
    device_id uuid NOT NULL REFERENCES public.desktop_backup_devices(id) ON DELETE CASCADE,
    version bigint NOT NULL,
    payload text NOT NULL CHECK (length(payload) BETWEEN 1 AND 8388608),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (device_id, version)
);
ALTER TABLE public.desktop_backup_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.desktop_backup_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.desktop_backup_devices, public.desktop_backup_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.desktop_backup_devices TO service_role;
GRANT SELECT ON public.desktop_backup_snapshots TO service_role;

CREATE FUNCTION public.save_desktop_backup(p_device_id uuid, p_token text, p_version bigint, p_payload text)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
    device public.desktop_backup_devices;
    accepted_at timestamptz := now();
BEGIN
    IF p_token IS NULL OR length(p_token) <> 43 OR p_version IS NULL OR p_version < 0
        OR p_payload IS NULL OR length(p_payload) NOT BETWEEN 1 AND 8388608 THEN
        RAISE EXCEPTION 'Invalid backup request' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO device FROM public.desktop_backup_devices
    WHERE id = p_device_id AND revoked_at IS NULL
        AND token_hash = sha256(convert_to(p_token,'UTF8'))
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Desktop backup access denied' USING ERRCODE = '42501';
    END IF;
    IF p_version <= device.last_version THEN
        IF EXISTS (SELECT 1 FROM public.desktop_backup_snapshots
            WHERE device_id=p_device_id AND version=p_version AND payload=p_payload) THEN
            RETURN device.last_backup_at;
        END IF;
        RAISE EXCEPTION 'Backup sequence is out of date. Pair the restored desktop again.' USING ERRCODE = '23505';
    END IF;

    INSERT INTO public.desktop_backup_snapshots (device_id,version,payload)
    VALUES (p_device_id,p_version,p_payload);
    DELETE FROM public.desktop_backup_snapshots WHERE device_id=p_device_id AND version IN (
        SELECT version FROM public.desktop_backup_snapshots WHERE device_id=p_device_id
        ORDER BY version DESC OFFSET 3
    );
    UPDATE public.desktop_backup_devices SET last_backup_at=accepted_at,last_version=p_version WHERE id=p_device_id;
    RETURN accepted_at;
END $$;
REVOKE ALL ON FUNCTION public.save_desktop_backup(uuid,text,bigint,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_desktop_backup(uuid,text,bigint,text) TO anon, authenticated;
