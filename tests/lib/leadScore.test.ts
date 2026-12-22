import { describe, it, expect } from "vitest";
import { brandKey, classifyWebsite, scoreLead, type ScoreInput } from "@/lib/tools/leadScore";

const base: ScoreInput = {
  name: "Klinik Anggadita Medika",
  website: null,
  rating: 4.9,
  ratingCount: 199,
  businessStatus: "OPERATIONAL",
  phoneNorm: "6285286368348",
};

describe("classifyWebsite", () => {
  it("treats social profiles, link-in-bio and free pages as no real website", () => {
    expect(classifyWebsite("https://www.instagram.com/klinik.sehat")).toEqual({ presence: "social", label: "Instagram" });
    expect(classifyWebsite("http://m.facebook.com/klinik")).toEqual({ presence: "social", label: "Facebook" });
    expect(classifyWebsite("linktr.ee/klinik")).toEqual({ presence: "social", label: "link-in-bio" });
    expect(classifyWebsite("https://wa.me/6281234567890")).toEqual({ presence: "social", label: "link WhatsApp" });
    expect(classifyWebsite("https://sites.google.com/view/klinik")).toEqual({ presence: "social", label: "halaman Google" });
    expect(classifyWebsite("https://kliniksehat.blogspot.com")).toEqual({ presence: "social", label: "halaman gratis" });
  });

  it("recognises real websites and empty values", () => {
    expect(classifyWebsite("https://kliniksehat.co.id")).toEqual({ presence: "website", label: null });
    expect(classifyWebsite("https://notinstagram.com")).toEqual({ presence: "website", label: null });
    expect(classifyWebsite(null)).toEqual({ presence: "none", label: null });
    expect(classifyWebsite("  ")).toEqual({ presence: "none", label: null });
  });
});

describe("brandKey", () => {
  it("ignores category words so unrelated clinics do not look like a chain", () => {
    expect(brandKey("Klinik Pratama Mentari CDC")).toBe("mentari cdc");
    expect(brandKey("Klinik Pratama Sehat Sentosa")).toBe("sehat sentosa");
    expect(brandKey("Apotek K-24 Karawang Barat")).toBe("k 24");
  });
});

describe("scoreLead", () => {
  it("ranks a busy, well-rated business without a website as high potential", () => {
    const p = scoreLead(base);
    expect(p.tier).toBe("high");
    expect(p.score).toBe(35 + 20 + 15 + 15);
  });

  it("scores Instagram-only above no website at all", () => {
    expect(scoreLead({ ...base, website: "https://instagram.com/x" }).score).toBeGreaterThan(scoreLead(base).score);
    expect(scoreLead({ ...base, website: "https://instagram.com/x" }).webLabel).toBe("Instagram");
  });

  it("marks barely-reviewed businesses without a mobile number as low", () => {
    expect(scoreLead({ ...base, rating: null, ratingCount: 2, phoneNorm: "62267123456" }).tier).toBe("low");
  });

  it("excludes chains, public institutions, branches and closed places", () => {
    expect(scoreLead({ ...base, name: "Apotek K-24 Karawang" }).tier).toBe("excluded");
    expect(scoreLead({ ...base, name: "Puskesmas Telukjambe" }).tier).toBe("excluded");
    expect(scoreLead({ ...base, name: "Oza Medika Karawang (Head Office)" }).tier).toBe("excluded");
    expect(scoreLead({ ...base, brandRepeats: 3 }).tier).toBe("excluded");
    expect(scoreLead({ ...base, businessStatus: "CLOSED_PERMANENTLY" }).tier).toBe("excluded");
  });

  it("penalises temporary closure and keeps the score within 0-100", () => {
    const closed = scoreLead({ ...base, businessStatus: "CLOSED_TEMPORARILY" });
    expect(closed.score).toBe(85 - 40);
    expect(scoreLead({ ...base, ratingCount: 0, rating: 2, phoneNorm: "", businessStatus: "CLOSED_TEMPORARILY" }).score).toBe(0);
  });
});
