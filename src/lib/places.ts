// Google Maps (API officielle « Places API (New) », recherche texte) : nom,
// adresse, téléphone et site des entreprises d'un métier dans une ville.
// L'e-mail n'est pas dans Google Maps : il est lu ensuite sur le site par la
// recherche de coordonnées. Partie pure (requête et lecture de la réponse).

import { cleNom } from "./annuaire";
import type { ProspectTrouve } from "./osm";

// Champs demandés : téléphone et site font partie des champs « Enterprise »
// (1 000 requêtes offertes par mois chez Google, voir places.server.ts).
export const CHAMPS_PLACES = [
  "places.id",
  "places.displayName",
  "places.formattedAddress",
  "places.nationalPhoneNumber",
  "places.websiteUri",
  "places.businessStatus",
  "nextPageToken",
].join(",");

export const PAGES_MAX = 3; // 20 résultats par page, 60 au plus par recherche

export function corpsRecherche(metier: string, ville: string, page?: string) {
  return {
    textQuery: `${metier} ${ville.trim()}`,
    languageCode: "fr",
    regionCode: "FR",
    pageSize: 20,
    ...(page ? { pageToken: page } : {}),
  };
}

type Place = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  websiteUri?: string;
  businessStatus?: string;
};

// Sites qui ne sont pas celui de l'entreprise (annuaires, réseaux sociaux) :
// on ne les garde pas, la page de l'entreprise n'y donne pas son e-mail.
const SITES_ECARTES =
  /(facebook|instagram|linkedin|pagesjaunes|google|wixsite\.com\/?$|houzz|travaux\.com|habitatpresto)/i;

export function lirePlaces(json: unknown): {
  prospects: ProspectTrouve[];
  suivante: string | null;
} {
  const j = (json ?? {}) as { places?: Place[]; nextPageToken?: string };
  const prospects = (j.places ?? [])
    .filter(
      (p) =>
        p.id &&
        p.displayName?.text &&
        (!p.businessStatus || p.businessStatus === "OPERATIONAL"),
    )
    .map((p) => ({
      nom: p.displayName!.text!.trim(),
      email: null,
      telephone: p.nationalPhoneNumber?.trim() || null,
      site:
        p.websiteUri && !SITES_ECARTES.test(p.websiteUri) ? p.websiteUri : null,
      adresse: p.formattedAddress?.replace(/, France$/, "").trim() || null,
      osm_id: `gmaps:${p.id}`,
    }));
  return { prospects, suivante: j.nextPageToken || null };
}

// OpenStreetMap et Google Maps réunis : une entreprise présente des deux
// côtés (même nom) n'apparaît qu'une fois, complétée par Google Maps.
export function unirCartes(
  osm: ProspectTrouve[],
  gmaps: ProspectTrouve[],
): ProspectTrouve[] {
  const sortie = osm.map((p) => ({ ...p }));
  for (const g of gmaps) {
    const n = cleNom(g.nom);
    const deja = n ? sortie.find((p) => cleNom(p.nom) === n) : undefined;
    if (deja) {
      deja.telephone ??= g.telephone;
      deja.site ??= g.site;
      deja.adresse ??= g.adresse;
    } else sortie.push(g);
  }
  return sortie;
}
