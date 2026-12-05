import { describe, expect, it } from "vitest";
import { classerPhotos, lireMotsCles, motsClesDeSecours, orientationDuFormat } from "./recherche-photo";

describe("recherche de vraie photo", () => {
  it("lit les mots-clés de l'IA", () => {
    expect(lireMotsCles("STOCK: construction worker, smartphone, renovation site")).toBe("construction worker smartphone renovation site");
  });
  it("refuse une réponse vide", () => {
    expect(lireMotsCles("")).toBeNull();
  });
  it("tire des noms concrets de la description en secours", () => {
    expect(motsClesDeSecours("A realistic photo of a French craftsman wearing a helmet on a renovation site")).toBe("craftsman helmet renovation site");
  });
  it("choisit l'orientation selon le format du réseau", () => {
    expect(orientationDuFormat([1080, 1920])).toBe("portrait");
    expect(orientationDuFormat([1200, 627])).toBe("paysage");
    expect(orientationDuFormat([1080, 1080])).toBe("carre");
  });

  it("classe les photos par fidélité et écarte celles hors marque", () => {
    const photos = [
      { id: 1, alt: "Shirtless man screaming in hard hat" },
      { id: 2, alt: "Woman in office" },
      { id: 3, alt: "Construction worker holding a digital tablet on site" },
    ];
    expect(classerPhotos(photos, (p) => p.alt, "construction worker digital tablet").map((p) => p.id)).toEqual([3, 2]);
  });
});
