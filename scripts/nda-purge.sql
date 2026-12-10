-- ============================================================================
-- Pemusnahan Informasi Rahasia & Cache MAGMA Pasca Kompetisi (NDA Pasal 7(1))
-- ============================================================================
-- Jalankan maksimal 7 hari kalender setelah kompetisi berakhir (kecuali bila
-- sistem dilanjutkan / diambil alih secara resmi oleh PVMBG — Peraturan 9.1).
-- Untuk Supabase Cloud: jalankan SQL ini lalu hapus project sementara di
-- dashboard Supabase.
-- ============================================================================

BEGIN;

DELETE FROM cache_entries;
DELETE FROM auth_tokens;
DELETE FROM worker_state;

-- Opsional bila layanan dinonaktifkan total pasca kompetisi:
-- DELETE FROM push_subscriptions;

COMMIT;
