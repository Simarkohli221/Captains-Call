-- Shared trigger functions used by later migrations.
-- gen_random_uuid() is built into PostgreSQL 13+, so no extension is required.

-- Keeps updated_at current on every UPDATE.
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Rejects UPDATEs on append-only tables (snapshots, reasons, evaluations).
-- Deletes are still governed by foreign keys so user data can be erased.
CREATE FUNCTION forbid_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable and cannot be updated', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END;
$$;
