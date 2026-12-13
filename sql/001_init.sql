-- ============================================================================
-- Lentera Bumi Backend — Inisialisasi Skema PostgreSQL / Supabase Cloud
-- ============================================================================
-- Murni standar PostgreSQL (driver `pg` tanpa SDK proprietary Supabase).
-- Wajib mengaktifkan Row Level Security (RLS) tanpa policy anon/authenticated
-- agar Supabase PostgREST Data API (rest/v1) tertutup total.
-- ============================================================================

CREATE TABLE IF NOT EXISTS cache_entries (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL,
  source_updated_at TIMESTAMPTZ NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  tautan_sumber TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_cache_entries_expires_at
  ON cache_entries (expires_at);

CREATE TABLE IF NOT EXISTS auth_tokens (
  provider TEXT PRIMARY KEY,
  encrypted_token TEXT NULL,
  token_expires_at TIMESTAMPTZ NULL,
  last_login_at TIMESTAMPTZ NULL,
  lock_owner TEXT NULL,
  lock_until TIMESTAMPTZ NULL,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  circuit_open_until TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint_hash TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  lokasi_jenis TEXT NOT NULL CHECK (lokasi_jenis IN ('titik', 'kecamatan')),
  lat_rounded DOUBLE PRECISION NULL,
  lng_rounded DOUBLE PRECISION NULL,
  id_kecamatan TEXT NULL,
  kabupaten TEXT NULL,
  provinsi TEXT NULL,
  wilayah TEXT NOT NULL,
  ringkasan_zona TEXT NULL,
  krb_volcano_code TEXT NULL,
  krb_volcano_name TEXT NULL,
  krb_tingkat INTEGER NULL,
  in_tsunami_zone BOOLEAN NOT NULL DEFAULT FALSE,
  jenis_json TEXT NOT NULL,
  menerima_gempa BOOLEAN NOT NULL DEFAULT FALSE,
  dibuat TIMESTAMPTZ NOT NULL,
  last_active_at TIMESTAMPTZ NOT NULL,
  kabar_terakhir_judul TEXT NULL,
  kabar_terakhir_waktu TIMESTAMPTZ NULL
);

-- Migrasi idempoten v0.6.0: lepas UNIQUE endpoint_hash agar 1 perangkat dapat memantau maks. 3 rumah
ALTER TABLE push_subscriptions
  DROP CONSTRAINT IF EXISTS push_subscriptions_endpoint_hash_key;

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_endpoint_hash
  ON push_subscriptions (endpoint_hash);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_last_active
  ON push_subscriptions (last_active_at);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_krb_code
  ON push_subscriptions (krb_volcano_code);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_kabupaten
  ON push_subscriptions (kabupaten);

CREATE TABLE IF NOT EXISTS worker_state (
  state_key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- Keamanan Supabase Cloud (Ketentuan Teknis 7.1 & 10.5):
-- Aktifkan RLS di seluruh 4 tabel TANPA policy untuk role anon/authenticated
-- sehingga PostgREST publik terkunci 100%, sementara role koneksi backend `pg`
-- (postgres / table owner) tetap beroperasi penuh.
-- ============================================================================
ALTER TABLE cache_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE worker_state ENABLE ROW LEVEL SECURITY;
