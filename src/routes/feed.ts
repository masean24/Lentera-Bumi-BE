import type { FastifyInstance } from "fastify";
import {
  normalizePagA,
  normalizePressReleaseRingkas,
  toWibIso,
} from "../magma/normalizers.js";
import type { MagmaService } from "../magma/service.js";
import { SUMBER_RESMI } from "../types.js";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const MAX_FEED_ENTRIES = 30;

interface AtomEntry {
  id: string;
  title: string;
  link: string;
  updatedIso: string;
  sortMs: number;
  summary: string;
  category: string;
}

function escapeXml(raw: string): string {
  // Buang karakter kontrol XML 1.0 yang tidak sah, lalu escape entitas standar
  const cleaned = raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  return cleaned
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeRfc3339(raw: string | null | undefined, fallbackIso: string): {
  iso: string;
  ms: number;
} {
  if (raw) {
    const trimmed = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const iso = `${trimmed}T00:00:00+07:00`;
      const ms = Date.parse(iso);
      if (!Number.isNaN(ms)) return { iso, ms };
    }
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      return { iso: toWibIso(new Date(ms)), ms };
    }
  }
  const fbMs = Date.parse(fallbackIso);
  return { iso: fallbackIso, ms: Number.isNaN(fbMs) ? Date.now() : fbMs };
}

export function registerFeedRoutes(app: FastifyInstance, service: MagmaService): void {
  // GET /api/feed/kabar.xml — Atom 1.0 feed (30 entri terbaru: status gunung api & laporan khusus PVMBG)
  app.get("/api/feed/kabar.xml", async (_req, reply) => {
    const siteUrl = service.appConfig.publicSiteUrl;
    const nowIso = toWibIso();

    const [volcanoRes, pressRes] = await Promise.all([
      service.getVolcanoMaster(),
      service.clientInstance
        .fetchAuthJson<unknown>(
          "/api/v2/press-release",
          { page: 1, limit: 15 },
          {
            // Berbagi kunci cache persis dengan GET /api/laporan-khusus (0 kuota tambahan)
            cacheKey: "v2:press-release:list:p1:v:q:d:s",
            ttlMs: 30 * MINUTE,
            staleThresholdMs: 1 * HOUR,
            tautanSumber: "https://magma.esdm.go.id/v1/press-release",
          },
        )
        .catch(() => null),
    ]);

    const entries: AtomEntry[] = [];

    // 1. Gunung api di atas Normal (Level II-IV) dengan status resmi verbatim PVMBG
    const activeVolcanoes = volcanoRes.entries
      .filter((e) => e.ringkas.level.angka >= 2 && Boolean(e.ringkas.kode))
      .sort((a, b) => {
        const msA = a.ringkas.berlakuSejak ? Date.parse(`${a.ringkas.berlakuSejak}T00:00:00+07:00`) : 0;
        const msB = b.ringkas.berlakuSejak ? Date.parse(`${b.ringkas.berlakuSejak}T00:00:00+07:00`) : 0;
        if (msA !== msB) return msB - msA;
        return b.ringkas.level.angka - a.ringkas.level.angka;
      });

    for (const v of activeVolcanoes.slice(0, 20)) {
      const kode = v.ringkas.kode!;
      const ts = normalizeRfc3339(
        v.ringkas.berlakuSejak ?? volcanoRes.meta.diperbaruiSumber,
        nowIso,
      );
      const lokasi = [v.ringkas.kabupaten, v.ringkas.provinsi].filter(Boolean).join(", ");
      const sejak = v.ringkas.berlakuSejak ? ` (berlaku sejak ${v.ringkas.berlakuSejak})` : "";

      entries.push({
        id: `urn:lenterabumi:gunung-api:${kode}:${v.ringkas.level.angka}:${v.ringkas.berlakuSejak ?? "aktif"}`,
        title: `Gunung ${v.ringkas.nama} — ${v.ringkas.level.teks}`,
        link: `${siteUrl}/gunung-api/${encodeURIComponent(kode)}`,
        updatedIso: ts.iso,
        sortMs: ts.ms,
        summary: `Status resmi Gunung ${v.ringkas.nama}${lokasi ? ` (${lokasi})` : ""}: ${v.ringkas.level.teks}${sejak}. Sumber: ${SUMBER_RESMI}. Bukan kanal peringatan resmi.`,
        category: "gunung-api",
      });
    }

    // 2. Laporan khusus resmi PVMBG terbaru
    if (pressRes) {
      const pag = normalizePagA<Record<string, unknown>>(pressRes.payload, 1);
      for (const rawItem of pag.items.slice(0, 15)) {
        const pr = normalizePressReleaseRingkas(rawItem, service.appConfig.magmaImageHosts);
        if (!pr.route || !pr.judul) continue;
        const ts = normalizeRfc3339(pr.tanggal, nowIso);
        const gunungNote = pr.gunung?.nama ? ` terkait Gunung ${pr.gunung.nama}` : "";
        const penulisNote = pr.penulis ? ` oleh ${pr.penulis}` : "";
        const waktuNote = pr.tanggal ? ` (${pr.tanggal})` : "";

        entries.push({
          id: `urn:lenterabumi:laporan-khusus:${pr.route}`,
          title: pr.judul,
          link: `${siteUrl}/kabar/${encodeURIComponent(pr.route)}`,
          updatedIso: ts.iso,
          sortMs: ts.ms,
          summary: `Laporan Khusus PVMBG${gunungNote}${penulisNote}${waktuNote}. Sumber: ${SUMBER_RESMI}. Bukan kanal peringatan resmi.`,
          category: "laporan-khusus",
        });
      }
    }

    entries.sort((a, b) => b.sortMs - a.sortMs);
    const topEntries = entries.slice(0, MAX_FEED_ENTRIES);
    const feedUpdatedIso = topEntries[0]?.updatedIso ?? volcanoRes.meta.diambil ?? nowIso;

    const entryXml = topEntries
      .map(
        (e) =>
          `  <entry>\n` +
          `    <id>${escapeXml(e.id)}</id>\n` +
          `    <title>${escapeXml(e.title)}</title>\n` +
          `    <link href="${escapeXml(e.link)}" rel="alternate" type="text/html"/>\n` +
          `    <updated>${escapeXml(e.updatedIso)}</updated>\n` +
          `    <category term="${escapeXml(e.category)}"/>\n` +
          `    <summary type="text">${escapeXml(e.summary)}</summary>\n` +
          `  </entry>`,
      )
      .join("\n");

    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="id">\n` +
      `  <id>${escapeXml(`${siteUrl}/api/feed/kabar.xml`)}</id>\n` +
      `  <title>Lentera Bumi — Kabar Kebencanaan Geologi (${escapeXml(SUMBER_RESMI)})</title>\n` +
      `  <subtitle>Status gunung api dan laporan khusus resmi dari ${escapeXml(SUMBER_RESMI)}. Bukan kanal peringatan resmi PVMBG.</subtitle>\n` +
      `  <link href="${escapeXml(`${siteUrl}/api/feed/kabar.xml`)}" rel="self" type="application/atom+xml"/>\n` +
      `  <link href="${escapeXml(`${siteUrl}/`)}" rel="alternate" type="text/html"/>\n` +
      `  <updated>${escapeXml(feedUpdatedIso)}</updated>\n` +
      `  <author><name>Lentera Bumi</name></author>\n` +
      `  <rights>Sumber data: ${escapeXml(SUMBER_RESMI)} (Badan Geologi, Kementerian ESDM). Bukan kanal peringatan resmi PVMBG.</rights>\n` +
      (entryXml ? `${entryXml}\n` : "") +
      `</feed>\n`;

    return reply
      .header("Content-Type", "application/atom+xml; charset=utf-8")
      .header("Cache-Control", "public, max-age=300")
      .header("X-Content-Type-Options", "nosniff")
      .status(200)
      .send(xml);
  });
}
