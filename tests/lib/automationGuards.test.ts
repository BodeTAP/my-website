import { describe, it, expect } from "vitest";
import { fixGreeting, formatOpener, isSendWindow, lintOpener, wibGreeting, lintReply, startOfWibDay } from "@/lib/automation/guards";

describe("lintOpener", () => {
  const ok = "Halo, dari MFWEB. Klinik Anda punya rating 4,8 dari 120 ulasan tapi belum ada website di Google Maps. Apakah sudah terpikir punya website sendiri?";
  it("accepts a short observant question", () => expect(lintOpener(ok, "Jl. X, Bekasi")).toBeNull());
  it("rejects missing question, links, prices, long text", () => {
    expect(lintOpener("Halo, kami buat website.", "")).toMatch(/pertanyaan/);
    expect(lintOpener("Cek mfweb.maffisorp.id ya?", "")).toMatch(/tautan/);
    expect(lintOpener("Website mulai Rp800 ribu, mau?", "")).toMatch(/harga/);
    expect(lintOpener(`${"kata ".repeat(61)}?`, "")).toMatch(/60 kata/);
  });
  it("only mentions Karawang for Karawang leads", () => {
    const t = "Dari MFWEB di Karawang, sudah punya website?";
    expect(lintOpener(t, "Jl. A, Bekasi")).toMatch(/Karawang/);
    expect(lintOpener(t, "Jl. A, Karawang Barat")).toBeNull();
  });
});

describe("lintReply", () => {
  it("allows prices from the table and rejects invented ones", () => {
    expect(lintReply("Landing page Rp800 ribu ya kak, mau dibuatkan contohnya?")).toBeNull();
    expect(lintReply("Company profile Rp1,5-3,5 juta, tergantung halaman.")).toBeNull();
    expect(lintReply("Cukup Rp300 ribu saja kak")).toMatch(/harga tidak dikenal/);
    expect(lintReply("Toko online 2 juta")).toMatch(/harga tidak dikenal/);
  });
  it("ignores non-money numbers and rejects foreign links", () => {
    expect(lintReply("Ada 3 contoh desain, mau saya kirim?")).toBeNull();
    expect(lintReply("Lihat https://evil.example/x")).toMatch(/tautan/);
    expect(lintReply("Lihat https://mfweb.maffisorp.id")).toBeNull();
  });
});

describe("lintReply with owner knowledge", () => {
  const knowledge = "Maintenance Rp150 ribu per bulan. Contoh: https://contoh.id/portofolio";
  it("accepts amounts and links that the owner wrote", () => {
    expect(lintReply("Maintenance Rp150 ribu per bulan ya.", knowledge)).toBeNull();
    expect(lintReply("Contohnya di https://contoh.id/portofolio.", knowledge)).toBeNull();
  });
  it("still rejects what is in neither source", () => {
    expect(lintReply("Maintenance Rp150 ribu per bulan ya.")).toMatch(/harga tidak dikenal/);
    expect(lintReply("Lihat https://lain.id/x", knowledge)).toMatch(/tautan tidak dikenal/);
  });
});

describe("send window (WIB)", () => {
  it("is Mon–Sat 09–17 WIB", () => {
    expect(isSendWindow(new Date("2026-12-21T03:00:00Z"))).toBe(true); // Mon 10:00 WIB
    expect(isSendWindow(new Date("2026-12-21T01:00:00Z"))).toBe(false); // Mon 08:00 WIB
    expect(isSendWindow(new Date("2026-12-21T10:00:00Z"))).toBe(false); // Mon 17:00 WIB
    expect(isSendWindow(new Date("2026-12-20T03:00:00Z"))).toBe(false); // Sun
  });
  it("start of WIB day is 17:00Z the day before", () => {
    expect(startOfWibDay(new Date("2026-12-21T03:00:00Z")).toISOString()).toBe("2026-12-20T17:00:00.000Z");
  });
});

describe("formatOpener", () => {
  it("splits greeting, observation and question into paragraphs", () => {
    const out = formatOpener("Halo Bapak/Ibu, saya dari MFWEB. Rating 4,6 dari 304 ulasan. Belum ada website. Sudah terpikir punya?");
    expect(out).toBe("Halo Bapak/Ibu, saya dari MFWEB.\n\nRating 4,6 dari 304 ulasan. Belum ada website.\n\nSudah terpikir punya?");
  });
  it("leaves decimals and short messages intact", () => {
    expect(formatOpener("Rating 4.6 bagus. Mau?")).toBe("Rating 4.6 bagus.\n\nMau?");
  });
});

describe("WIB greeting", () => {
  const at = (utcHour: number) => new Date(Date.UTC(2026, 11, 22, utcHour, 30)); // WIB = UTC+7
  it("matches the WIB clock", () => {
    expect(wibGreeting(at(3))).toBe("Selamat pagi"); // 10:30 WIB
    expect(wibGreeting(at(6))).toBe("Selamat siang"); // 13:30 WIB
    expect(wibGreeting(at(9))).toBe("Selamat sore"); // 16:30 WIB
    expect(wibGreeting(at(12))).toBe("Selamat malam"); // 19:30 WIB
  });
  it("fixes a wrong greeting and leaves other openers alone", () => {
    expect(fixGreeting("Selamat sore Bapak/Ibu, saya dari MFWEB.", at(3))).toBe("Selamat pagi Bapak/Ibu, saya dari MFWEB.");
    expect(fixGreeting("Halo Bapak/Ibu.", at(3))).toBe("Halo Bapak/Ibu.");
  });
});
