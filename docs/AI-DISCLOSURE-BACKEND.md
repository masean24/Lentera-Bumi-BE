# Pernyataan Penggunaan Asisten Kecerdasan Artifisial (AI Disclosure) — Backend Lentera Bumi

> Disusun untuk memenuhi **Ketentuan Teknis & Keamanan Bagian 9 (Penggunaan Asisten Kecerdasan Artifisial)** MAGMA API Hackathon 2026.

## 1. Asisten AI yang Digunakan

| Asisten / Alat AI | Kegunaan dalam Pengembangan Backend |
| :--- | :--- |
| **Google Antigravity (Gemini)** | Perancangan arsitektur backend, penyusunan boilerplate TypeScript/Fastify, implementasi normalisasi 15 quirk MAGMA API v2, penguatan kontrol keamanan (anti-SSRF, sanitasi HTML AST, anti-XXE, RLS SQL, redaksi log), penyusunan rangkaian uji Vitest + Ajv2020, serta penulisan dokumentasi teknis & SBOM. |

## 2. Batasan & Kepatuhan

1. **Tidak Ada Layanan AI/LLM di Runtime Aplikasi:** Backend Lentera Bumi **tidak memanggil API AI/LLM eksternal maupun lokal** saat melayani warga. Seluruh data kebencanaan, status gunung api, rekomendasi, dan ringkasan notifikasi berasal 100% secara deterministik dari **MAGMA Open API v2 (PVMBG)** tanpa perubahan makna, prakiraan, atau skor buatan.
2. **Tanggung Jawab Penuh Tim:** Seluruh kode sumber, konfigurasi keamanan, dan pengujian otomatis telah diperiksa, diverifikasi melalui `npm run typecheck`, `npm test`, `npm audit --omit=dev`, serta smoke test langsung oleh tim. Tim bertanggung jawab penuh atas kebenaran, keamanan, dan kepatuhan lisensi seluruh berkas yang diserahkan dan siap menjelaskan setiap bagian kode saat sesi presentasi/demonstrasi finalis.
3. **Kerahasiaan & NDA:** Tidak ada kredensial MAGMA (`MAGMA_APP_ID`, `MAGMA_SECRET_KEY`, token Bearer) maupun dokumen NDA di `.local-aturan/` yang dimasukkan ke kode sumber, repositori GitHub, atau Docker image.
