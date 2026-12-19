import { CHAMPS_PLACES, PAGES_MAX, corpsRecherche, lirePlaces } from "./places";
import type { ProspectTrouve } from "./osm";

// Recherche Google Maps (clé GOOGLE_PLACES_API_KEY). Sans clé : rien, les
// autres sources (OpenStreetMap, annuaire officiel) continuent seules.
// Coût : Google offre 1 000 requêtes par mois pour ces champs ; un plafond de
// requêtes par jour est réglé dans la console Google Cloud pour rester gratuit.
export const placesConfigure = () => Boolean(process.env.GOOGLE_PLACES_API_KEY);

export async function chercherGoogleMaps(
  metier: string,
  ville: string,
  max: number,
): Promise<ProspectTrouve[]> {
  const cle = process.env.GOOGLE_PLACES_API_KEY;
  if (!cle) {
    console.info("Google Maps : clé GOOGLE_PLACES_API_KEY absente");
    return [];
  }
  const sortie: ProspectTrouve[] = [];
  let page: string | undefined;
  for (let i = 0; i < PAGES_MAX && sortie.length < max; i++) {
    const r = await fetch(
      "https://places.googleapis.com/v1/places:searchText",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": cle,
          "X-Goog-FieldMask": CHAMPS_PLACES,
        },
        body: JSON.stringify(corpsRecherche(metier, ville, page)),
        signal: AbortSignal.timeout(20_000),
      },
    );
    if (!r.ok) {
      console.warn("Google Maps", r.status, (await r.text()).slice(0, 200));
      break;
    }
    const { prospects, suivante } = lirePlaces(await r.json());
    sortie.push(...prospects);
    if (!suivante) break;
    page = suivante;
  }
  return sortie.slice(0, max);
}
