import sanitizeHtml from "sanitize-html";

const ALLOWED_HTML_TAGS = ["p", "br", "ol", "ul", "li", "strong", "em"];
const ALLOWED_PRESS_RELEASE_HTML_TAGS = [
  ...ALLOWED_HTML_TAGS,
  "h2",
  "h3",
  "h4",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
];

/**
 * Sanitasi HTML berbasis AST sesuai KONTRAK-API.md §2.3 & Ketentuan Teknis 7.1.
 * Mempertahankan struktur <ol><li> untuk rekomendasi VAR dan membuang semua atribut & skrip.
 */
export function sanitizeHtmlSafe(dirty: string | null | undefined): string {
  if (!dirty || typeof dirty !== "string") return "";
  return sanitizeHtml(dirty, {
    allowedTags: ALLOWED_HTML_TAGS,
    allowedAttributes: {},
    allowedSchemes: [],
    disallowedTagsMode: "discard",
  }).trim();
}

/**
 * Sanitasi HTML khusus isi Laporan Khusus / Rilis Pers PVMBG.
 * Mempertahankan subjudul (h2–h4) dan tabel (table/thead/tbody/tr/th/td) tanpa atribut maupun skema URL.
 */
export function sanitizePressReleaseHtml(dirty: string | null | undefined): string {
  if (!dirty || typeof dirty !== "string") return "";
  return sanitizeHtml(dirty, {
    allowedTags: ALLOWED_PRESS_RELEASE_HTML_TAGS,
    allowedAttributes: {},
    allowedSchemes: [],
    disallowedTagsMode: "discard",
  }).trim();
}

/**
 * Menghapus seluruh tag HTML menjadi teks polos yang bersih (untuk deskripsi/rekomendasi gerakan tanah).
 */
export function stripHtmlToText(dirty: string | null | undefined): string {
  if (!dirty || typeof dirty !== "string") return "";
  const withLineBreaks = dirty
    .replace(/<\/?(?:p|div|li|br|tr|h[1-6])\b[^>]*>/gi, "\n")
    .replace(/\r\n?/g, "\n");
  const stripped = sanitizeHtml(withLineBreaks, {
    allowedTags: [],
    allowedAttributes: {},
    disallowedTagsMode: "discard",
  });
  return stripped
    .replace(/&nbsp;/gi, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .trim();
}
