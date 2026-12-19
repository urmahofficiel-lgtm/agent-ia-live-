import {
  fusionner,
  lireAnnuaire,
  urlAnnuaire,
  type EntrepriseAnnuaire,
  type ProspectComplet,
} from "./annuaire";
import { demanderIA } from "./ia.server";
import {
  lireReponseOverpass,
  requeteOverpass,
  type CodePays,
  type ProspectTrouve,
} from "./osm";
import {
  choisirCanal,
  consigneMessage,
  estOrganisme,
  lireMessage,
  type BrouillonProspect,
  type Canal,
  type ProspectARediger,
} from "./prospection";
import { marquesEtrangeres } from "./marque";
import { CATEGORIES } from "./osm";
import { chercherGoogleMaps } from "./places.server";
import { unirCartes } from "./places";

// OpenStreetMap (Overpass) : souvent téléphone, e-mail et site.
// Serveurs Overpass publics : le principal est souvent saturé, on essaie les
// miroirs ensuite.
const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

async function chercherOsm(
  categorie: string,
  ville: string,
  max: number,
  pays: CodePays,
): Promise<ProspectTrouve[]> {
  let derniere = "Service de recherche indisponible. Réessayez.";
  for (const url of OVERPASS) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "agent-ia-live/0.1 (prospection)",
          Accept: "application/json",
        },
        body: new URLSearchParams({
          data: requeteOverpass(categorie, ville, max, pays),
        }),
        signal: AbortSignal.timeout(55_000),
      });
      if (r.ok) return lireReponseOverpass(await r.text());
      derniere = `Service de recherche indisponible (${r.status}). Réessayez.`;
    } catch (e) {
      derniere = e instanceof Error ? e.message : derniere;
    }
    console.warn("OpenStreetMap", url, derniere);
  }
  throw new Error(derniere);
}

// Annuaire officiel des entreprises : codes postaux de la commune (API Géo),
// puis jusqu'à 2 pages de 25 établissements actifs.
async function chercherAnnuaire(
  categorie: string,
  ville: string,
  max: number,
): Promise<EntrepriseAnnuaire[]> {
  const g = await fetch(
    `https://geo.api.gouv.fr/communes?${new URLSearchParams({ nom: ville.trim(), fields: "nom,codesPostaux", boost: "population", limit: "1" })}`,
    { signal: AbortSignal.timeout(10_000) },
  );
  if (!g.ok) return [];
  const communes = (await g.json()) as { codesPostaux?: string[] }[];
  const cps = communes[0]?.codesPostaux ?? [];
  const sortie: EntrepriseAnnuaire[] = [];
  for (let page = 1; page <= 2 && sortie.length < max; page++) {
    const url = urlAnnuaire(categorie, cps, page);
    if (!url) break;
    const r = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) break;
    const lus = lireAnnuaire(await r.json(), cps);
    sortie.push(...lus);
    if (lus.length < 20) break;
  }
  return sortie;
}

// Entreprises d'une catégorie dans une ville : les deux sources en parallèle ;
// une source en panne n'empêche pas l'autre.
export async function chercherEntreprises(
  categorie: string,
  ville: string,
  max: number,
  pays: CodePays = "FR",
): Promise<(ProspectComplet & { pays: CodePays })[]> {
  const metier = CATEGORIES.find((c) => c.id === categorie)?.nom ?? categorie;
  const [osm, annuaire, gmaps] = await Promise.allSettled([
    chercherOsm(categorie, ville, max, pays),
    // L'annuaire officiel (SIRET, RGE) ne couvre que la France.
    pays === "FR" ? chercherAnnuaire(categorie, ville, max) : Promise.resolve([]),
    // Google Maps : téléphone et site (l'e-mail est lu ensuite sur le site).
    pays === "FR" ? chercherGoogleMaps(metier, ville, max) : Promise.resolve([]),
  ]);
  if (gmaps.status === "rejected") console.warn("Google Maps : échec", gmaps.reason);
  else console.info(`Google Maps : ${gmaps.value.length} résultat(s) pour ${metier} ${ville}`);
  const cartes = unirCartes(
    osm.status === "fulfilled" ? osm.value : [],
    gmaps.status === "fulfilled" ? gmaps.value : [],
  );
  if (
    !cartes.length &&
    osm.status === "rejected" &&
    (annuaire.status === "rejected" || !annuaire.value.length)
  )
    throw osm.reason;
  return fusionner(
    cartes,
    annuaire.status === "fulfilled" ? annuaire.value : [],
    max,
  )
    // CAUE, Maison de l'Architecture, Ordre… : pas des entreprises à démarcher.
    .filter((p) => !estOrganisme(p.nom))
    .map((p) => ({ ...p, pays }));
}

// Rédige le message (premier contact ou relance). Aucun envoi : le brouillon
// est enregistré « à valider ».
export async function redigerMessageProspect(
  p: ProspectARediger,
  prefere?: Canal,
  // Bouton de la page : réponse rapide. Moteur (agent e-mail) : plus de
  // patience quand les IA gratuites sont lentes.
  delaiTotal = 50_000,
): Promise<BrouillonProspect> {
  const canal = choisirCanal(p, prefere);
  const debut = Date.now();
  // Un message qui cite une autre marque (ancienne fiche) est réécrit une
  // fois, puis refusé : il ne doit jamais partir chez un prospect.
  for (let essai = 0; ; essai++) {
    const reponse = await demanderIA(consigneMessage(p, canal), {
      systeme:
        "Tu rédiges des messages de prospection B2B honnêtes et concis. Tu réponds uniquement en JSON valide.",
      maxTokens: 600,
      delaiTotal: essai ? Math.max(20_000, delaiTotal - (Date.now() - debut)) : delaiTotal,
      // Message court : Gemini répond en quelques secondes ; les modèles NVIDIA
      // gratuits sont parfois trop lents et épuisent le délai.
      gemini: "d'abord",
    });
    const brouillon = lireMessage(reponse, canal, p.genre);
    const autres = marquesEtrangeres(`${brouillon.objet}\n${brouillon.texte}`, p.contexte);
    if (!autres.length) return brouillon;
    if (essai >= 1)
      throw new Error(`Le message cite une autre marque (${autres.join(", ")}) au lieu de la vôtre : vérifiez la fiche de la marque, puis réessayez.`);
  }
}
