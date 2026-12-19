import { describe, expect, it } from "vitest";
import { corpsRecherche, lirePlaces } from "./places";

describe("Google Maps (Places)", () => {
  it("construit la recherche texte en français", () => {
    expect(corpsRecherche("Plombiers", " Bordeaux ")).toEqual({
      textQuery: "Plombiers Bordeaux",
      languageCode: "fr",
      regionCode: "FR",
      pageSize: 20,
    });
    expect(corpsRecherche("Plombiers", "Bordeaux", "abc").pageToken).toBe(
      "abc",
    );
  });

  it("lit nom, téléphone, site et adresse, écarte les fermés et les réseaux sociaux", () => {
    const { prospects, suivante } = lirePlaces({
      places: [
        {
          id: "a",
          displayName: { text: " Dupont Plomberie " },
          formattedAddress: "1 Rue X, 33000 Bordeaux, France",
          nationalPhoneNumber: "05 56 00 00 00",
          websiteUri: "https://dupont-plomberie.fr/",
        },
        {
          id: "b",
          displayName: { text: "Martin" },
          websiteUri: "https://www.facebook.com/martin",
        },
        {
          id: "c",
          displayName: { text: "Fermé" },
          businessStatus: "CLOSED_PERMANENTLY",
        },
        { displayName: { text: "Sans id" } },
      ],
      nextPageToken: "p2",
    });
    expect(suivante).toBe("p2");
    expect(prospects).toEqual([
      {
        nom: "Dupont Plomberie",
        email: null,
        telephone: "05 56 00 00 00",
        site: "https://dupont-plomberie.fr/",
        adresse: "1 Rue X, 33000 Bordeaux",
        osm_id: "gmaps:a",
      },
      {
        nom: "Martin",
        email: null,
        telephone: null,
        site: null,
        adresse: null,
        osm_id: "gmaps:b",
      },
    ]);
  });

  it("supporte une réponse vide", () => {
    expect(lirePlaces({})).toEqual({ prospects: [], suivante: null });
  });
});

describe("OpenStreetMap + Google Maps", () => {
  it("réunit les doublons et complète la fiche", async () => {
    const { unirCartes } = await import("./places");
    const osm = [
      {
        nom: "Dupont Plomberie",
        email: "a@b.fr",
        telephone: null,
        site: null,
        adresse: null,
        osm_id: "node/1",
      },
    ];
    const g = [
      {
        nom: "DUPONT PLOMBERIE",
        email: null,
        telephone: "05 56 00 00 00",
        site: "https://d.fr",
        adresse: "Bordeaux",
        osm_id: "gmaps:a",
      },
      {
        nom: "Autre",
        email: null,
        telephone: "06",
        site: null,
        adresse: null,
        osm_id: "gmaps:b",
      },
    ];
    expect(unirCartes(osm, g)).toEqual([
      {
        nom: "Dupont Plomberie",
        email: "a@b.fr",
        telephone: "05 56 00 00 00",
        site: "https://d.fr",
        adresse: "Bordeaux",
        osm_id: "node/1",
      },
      g[1],
    ]);
  });
});
