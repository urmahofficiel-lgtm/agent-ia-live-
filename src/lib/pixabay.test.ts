import { describe, expect, it } from "vitest";
import { choisirPhotoPixabay, choisirVideoPixabay, idPixabay } from "./pixabay";

describe("Pixabay en secours", () => {
  it("prend la première photo pas encore vue, avec un identifiant négatif", () => {
    const vus = new Set([idPixabay(1)]);
    const p = choisirPhotoPixabay([{ id: 1, largeImageURL: "a" }, { id: 2, largeImageURL: "b" }], vus);
    expect(p).toEqual({ id: -2, url: "b" });
  });
  it("choisit une vidéo assez longue et pas trop lourde", () => {
    const hits = [
      { id: 5, duration: 2, videos: { large: { url: "court" } } },
      { id: 6, duration: 12, videos: { large: { url: "lourd", size: 90_000_000 }, medium: { url: "moyen", size: 8_000_000 } } },
    ];
    expect(choisirVideoPixabay(hits, 6, new Set())).toEqual({ id: -6, url: "moyen" });
  });
});
