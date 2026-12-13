import { describe, expect, it } from "vitest";
import {
  aggregateMawarAbuFromVona,
  convertUtcToLocalWaktu,
  deriveVarPeriode,
  extractDeterministicKerentanan,
  formatRekomendasiHtml,
  mergeVolcanoListAndStatusDate,
  normalizeDateOnly,
  normalizeGerakanTanahDetail,
  normalizeGerakanTanahListItem,
  normalizeKamera,
  normalizeLocalDateTime,
  normalizePagA,
  normalizePagB,
  normalizePagC,
  normalizeVolcanoNameKey,
  parseDailySeismicFromVars,
  toPublicMagmaWebUrl,
  volcanoMatchesKabupaten,
} from "../src/magma/normalizers.js";

describe("Normalisasi 15 Quirk MAGMA API v2", () => {
  it("Quirk #3: menormalkan 3 format paginasi (Pag-A, Pag-B datar, Pag-C 0-indexed)", () => {
    const pagA = normalizePagA({ data: [1, 2], meta: { current_page: 2, last_page: 5, total: 10 } });
    expect(pagA).toEqual({ items: [1, 2], page: 2, totalPages: 5, total: 10 });

    const pagB = normalizePagB({ data: ["a"], current_page: 3, last_page: 4, total: 40 });
    expect(pagB).toEqual({ items: ["a"], page: 3, totalPages: 4, total: 40 });

    const pagC = normalizePagC({ success: true, data: { total: 25, offset: 10, limit: 10, data: ["x"] } }, 1);
    expect(pagC).toEqual({ items: ["x"], page: 2, totalPages: 3, total: 25 });
  });

  it("Quirk #5 & Kontrak v0.2.3: mengekstrak hanya tingkat kerentanan singkat dan menolak kutipan morfologi", () => {
    expect(
      extractDeterministicKerentanan(
        "<p>Longsor terjadi. Lokasi berada pada Zona Kerentanan Gerakan Tanah Menengah-Tinggi.</p>",
      ),
    ).toBe("Menengah hingga Tinggi");
    expect(extractDeterministicKerentanan("Tinggi")).toBe("Tinggi");
    expect(extractDeterministicKerentanan("Zona kerentanan gerakan tanah rendah")).toBe("Rendah");
    expect(
      extractDeterministicKerentanan(
        "Kondisi Daerah Calon Relokasi: Morfologi Wilayah calon relokasi/hunian tetap di Desa Batahan III secara umum merupakan dataran rendah.",
      ),
    ).toBeNull();
    expect(
      extractDeterministicKerentanan(
        "a. Morfologi Secara geomorfologi, Kawasan Koto Baru terletak pada zona dataran graben.",
      ),
    ).toBeNull();

    // Cek ekstraksi dari field rekomendasi pada list MAGMA & prioritas rentang ("Menengah hingga Tinggi") pada detail
    const fromListRek = normalizeGerakanTanahListItem(
      {
        id: "gm-garut-1",
        judul: "Kajian Garut",
        local_datetime: "2026-12-08 10:00:00",
        time_zone: "WIB",
        latitude: -7.46,
        longitude: 107.88,
        provinsi: "Jawa Barat",
        kabupaten_kota: "Garut",
        kecamatan: "Singajaya",
        kelurahan: "Girimukti",
        kerentanan: null,
        deskripsi: "Bersama ini kami sampaikan laporan hasil penyelidikan lapangan...",
        rekomendasi:
          "Kesimpulan Berdasarkan Peta Zona Kerentanan Gerakan Tanah Kabupaten Garut, lokasi ini terletak pada Zona Kerentanan Gerakan Tanah Menengah hingga Tinggi.",
      },
      ["vsi.esdm.go.id"],
    );
    expect(fromListRek.kerentanan).toBe("Menengah hingga Tinggi");

    const fromDetail = normalizeGerakanTanahDetail(
      {
        data: {
          laporan: {
            id: "gm-garut-1",
            judul: "Kajian Garut",
            local_datetime: "2026-12-08 10-00-00",
            time_zone: "WIB",
            tingkat_kerentanan: [],
            deskripsi:
              "<p>Zona Kerentanan Gerakan Tanah sebagian besar di zona Menengah dan sebagian kecil di zona Tinggi.</p>",
          },
          rekomendasi: [
            "Lokasi terletak pada Zona Kerentanan Gerakan Tanah Menengah hingga Tinggi.",
          ],
        },
      },
      null,
      ["vsi.esdm.go.id"],
    );
    expect(fromDetail.kerentanan).toBe("Menengah hingga Tinggi");
  });

  it("Catatan FE #2: mengubah rekomendasi teks polos bernomor MAGMA menjadi <ol><li> tersanitasi", () => {
    const semeruRaw =
      "Rekomendasi\n1. Tidak melakukan aktivitas di Besuk Kobokan sejauh 13 km.\n2. Tidak beraktivitas dalam radius 5 km.\n3. Mewaspadai potensi lahar.";
    const semeruHtml = formatRekomendasiHtml(semeruRaw);
    expect(semeruHtml).toBe(
      "<ol><li>Tidak melakukan aktivitas di Besuk Kobokan sejauh 13 km.</li><li>Tidak beraktivitas dalam radius 5 km.</li><li>Mewaspadai potensi lahar.</li></ol>",
    );

    const inlineRaw =
      "1. Potensi bahaya guguran lava 5 km. 2. Data pemantauan menunjukkan suplai magma. 3. Masyarakat agar waspada.";
    const inlineHtml = formatRekomendasiHtml(inlineRaw);
    expect(inlineHtml).toContain("<ol><li>Potensi bahaya guguran lava 5 km.</li><li>Data pemantauan menunjukkan suplai magma.</li><li>Masyarakat agar waspada.</li></ol>");
  });

  it("Quirk #6 & #7: menormalkan jam bertanda hubung (12-21-00) dan tanggal d-m-Y (07-12-2026)", () => {
    expect(normalizeLocalDateTime("2026-12-08 12-21-00")).toBe("2026-12-08 12:21:00");
    expect(normalizeLocalDateTime("", "08-12-2026", "09-05-00")).toBe("2026-12-08 09:05:00");
    expect(normalizeDateOnly("07-12-2026")).toBe("2026-12-07");
    expect(normalizeDateOnly("2026-12-07T03:00:00Z")).toBe("2026-12-07");
  });

  it("Quirk #9 & #10: menurunkan periode dari noticenumber dan mengonversi VONA issued_utc ke zona gunung", () => {
    expect(deriveVarPeriode("202612100600", "WIB")).toBe("00:00–06:00 WIB");
    expect(deriveVarPeriode("202612101200", "WITA")).toBe("06:00–12:00 WITA");
    expect(deriveVarPeriode("202612101800", "WIT")).toBe("12:00–18:00 WIT");
    expect(deriveVarPeriode("202612102400", "WIB")).toBe("00:00–24:00 WIB");

    const wita = convertUtcToLocalWaktu("2026-12-09 13:30:00", "WITA");
    expect(wita).toEqual({
      lokal: "2026-12-09 21:30:00",
      zona: "WITA",
      iso: "2026-12-09T13:30:00Z",
    });
  });

  it("Quirk #12 & #13: mencocokkan variasi Ili/Ile, multi-kabupaten koma, dan menjaga kode: null", () => {
    expect(normalizeVolcanoNameKey("Ile Lewotolok")).toBe(
      normalizeVolcanoNameKey("Ili Lewotolok"),
    );
    expect(volcanoMatchesKabupaten("Sleman, Magelang, Boyolali, Klaten", "KABUPATEN MAGELANG")).toBe(true);
    expect(volcanoMatchesKabupaten("Sleman, Magelang", "KABUPATEN BANTUL")).toBe(false);

    const unmatched: string[] = [];
    const merged = mergeVolcanoListAndStatusDate(
      [
        {
          ga_code: "ILT",
          ga_nama_gapi: "Ile Lewotolok",
          ga_kab_gapi: "Lembata",
          ga_prov_gapi: "Nusa Tenggara Timur",
          ga_elev_gapi: 1423,
          ga_lat_gapi: -8.272,
          ga_lon_gapi: 123.505,
          ga_status: 2,
          has_vona: false,
          since: { date: "2026-11-01", timezone_type: 8 },
        },
      ],
      {
        latest: [
          {
            level: 3,
            status: "Level III (Siaga)",
            daftar_gunungapi: [
              { name: "Ili Lewotolok", date: "2026-12-09" },
              { name: "Gunung Misterius", date: "2026-12-01" },
            ],
          },
        ],
      },
      (name) => unmatched.push(name),
    );

    const ilt = merged.find((m) => m.ringkas.kode === "ILT");
    expect(ilt?.ringkas.level.angka).toBe(3); // status-date menang atas volcano/list (Quirk #12)
    expect(ilt?.ringkas.berlakuSejak).toBe("2026-12-09");
    expect(unmatched).toEqual(["Gunung Misterius"]);
    expect(merged.some((m) => m.ringkas.nama === "Gunung Misterius" && m.ringkas.kode === null)).toBe(true);
  });

  it("menjumlahkan hitungan gempa harian murni dari beberapa laporan VAR di hari yang sama", () => {
    const daily = parseDailySeismicFromVars([
      {
        laporan_terakhir: {
          noticenumber: "202612100600",
          tanggal: "2026-12-10",
          gempa: { deskripsi: ["20 kali gempa Guguran.", "2 kali gempa Hembusan."] },
        },
      },
      {
        laporan_terakhir: {
          noticenumber: "202612101200",
          tanggal: "2026-12-10",
          gempa: { deskripsi: ["25 kali gempa Guguran.", "1 kali gempa Vulkanik Dangkal."] },
        },
      },
    ]);
    expect(daily).toEqual([
      {
        tanggal: "2026-12-10",
        guguran: 45,
        hembusan: 2,
        vulkanikDangkal: 1,
        vulkanikDalam: 0,
        tektonikLokal: 0,
      },
    ]);
  });

  it("v0.5.1: toPublicMagmaWebUrl memblokir URL API /api/v2/, VONA tidak salah tangkap koordinat 1-huruf, dan kamera.diambil selalu non-null", () => {
    expect(
      toPublicMagmaWebUrl(
        "https://vsi.esdm.go.id/data/api/v2/volcano/var/MER",
        "https://magma.esdm.go.id/v1/gunung-api/laporan",
      ),
    ).toBe("https://magma.esdm.go.id/v1/gunung-api/laporan");
    expect(
      toPublicMagmaWebUrl(
        "https://magma.esdm.go.id/volcano/activity-report/abc/detail",
        "https://magma.esdm.go.id",
      ),
    ).toBe("https://magma.esdm.go.id/volcano/activity-report/abc/detail");

    const mawar = aggregateMawarAbuFromVona([
      {
        cu_code: "ORANGE",
        vch_other: "",
        description: "Position 7.54 S, 110.44 E, ash intensity N/A, ash cloud moving to northwest.",
      },
      {
        cu_code: "YELLOW",
        vch_other: "SW",
        description: "Volcano location 8.10 S 112.92 E.",
      },
    ]);
    expect(mawar.distribusiArah).toEqual([
      { arah: "Barat Laut", jumlah: 1 },
      { arah: "Barat Daya", jumlah: 1 },
    ]);

    const cam = normalizeKamera(
      {
        id: "SMR:GLD1:CCTV:0",
        station: "GLD1",
        sensor: "CCTV",
        captured_at: null,
        urls: ["https://vsi.esdm.go.id/outpost-hub/visual-images/render/test.jpg"],
      },
      ["vsi.esdm.go.id"],
    );
    expect(cam).not.toBeNull();
    expect(typeof cam?.diambil).toBe("string");
    expect(cam?.diambil.length).toBeGreaterThan(10);
  });
});
