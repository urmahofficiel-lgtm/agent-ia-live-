import { z } from "zod";
import { PLATEFORMES } from "./plateformes";
import { MARCHE_DEFAUT, langueDuJour, marcheDe, type Canal } from "./marches";
import { JOURS_LINKEDIN, MAX_PAR_JOUR_CROISSANCE, PILIERS_CROISSANCE, consigneCroissance, jargonDans, pilier, resultatCroissance, videoTiktokPermise } from "./croissance";

// Pilote automatique : chaque jour, l'agent planifie seul N publications par
// réseau connecté, aux créneaux choisis (heure de Paris). Logique pure,
// partagée par le moteur, l'interface et le connecteur MCP.

export const CRENEAUX_DEFAUT = ["08:30", "12:30", "18:30"];
export const RYTHME_DEFAUT = 3;
export const RYTHME_MAX = 5;
export const CRENEAUX_MAX = 6;
export const HEURE_DEBUT_PLANIFICATION = 5; // premier passage après 05:00 (Paris)
const FUSEAU = "Europe/Paris";

export type Rythme = Record<string, number>;

// Réseaux que le pilote peut alimenter : pas de messagerie ni d'e-mail, pas
// de réseau « manuel » (profil Facebook perso, sans API), sauf les groupes
// Facebook : un post prêt à partager chaque jour.
export const estPilotable = (id: string) => {
  const p = PLATEFORMES.find((x) => x.id === id);
  return Boolean(
    p &&
    (!p.manuel || p.id === "facebook_groupe") &&
    (p.categorie === "reseau" || p.categorie === "local"),
  );
};

// Nombre de posts par jour d'un réseau : 3 par défaut, entre 1 et 5.
export function postsParJour(rythme: unknown, plateforme: string) {
  const brut =
    rythme && typeof rythme === "object"
      ? (rythme as Rythme)[plateforme]
      : undefined;
  const n = Math.round(Number(brut ?? RYTHME_DEFAUT));
  return Number.isFinite(n)
    ? Math.min(RYTHME_MAX, Math.max(1, n))
    : RYTHME_DEFAUT;
}

// Mode croissance : le rythme choisi, plafonné réseau par réseau (au-delà,
// chaque post de plus fait baisser la portée des autres).
// 0 = pas de post ce jour-là (Facebook arrêté, LinkedIn hors mardi et jeudi).
export function rythmeCroissance(rythme: unknown, plateformes: string[], jour?: string): Rythme {
  const semaine = jour ? new Date(`${jour}T12:00:00Z`).getUTCDay() : null;
  return Object.fromEntries(
    plateformes.map((p) => [
      p,
      p === "linkedin" && semaine !== null && !JOURS_LINKEDIN.includes(semaine)
        ? 0
        : Math.min(postsParJour(rythme, p), MAX_PAR_JOUR_CROISSANCE[p] ?? RYTHME_MAX),
    ]),
  );
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const versMinutes = (h: string) =>
  Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const versHeure = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

// Créneaux valides (« 8:30 » accepté), sans doublon, triés ; défaut si vide.
export function normaliserCreneaux(liste: unknown): string[] {
  const propres = (Array.isArray(liste) ? liste : [])
    .map((x) =>
      String(x ?? "")
        .trim()
        .replace(/^(\d):/, "0$1:"),
    )
    .filter((x) => HHMM.test(x));
  const uniques = [...new Set(propres)].sort().slice(0, CRENEAUX_MAX);
  return uniques.length ? uniques : [...CRENEAUX_DEFAUT];
}

// Heures de publication d'un réseau pour N posts : les créneaux choisis
// (répartis au mieux si N est plus petit), sinon N heures régulières entre
// 08:00 et 21:00, arrondies à 5 minutes.
export function heuresDuJour(n: number, creneaux: string[]): string[] {
  const c = normaliserCreneaux(creneaux);
  if (n <= 0) return [];
  if (n === c.length) return c;
  if (n < c.length) {
    if (n === 1) return [c[Math.floor((c.length - 1) / 2)]];
    return Array.from(
      { length: n },
      (_, i) => c[Math.round((i * (c.length - 1)) / (n - 1))],
    );
  }
  const debut = 8 * 60;
  const fin = 21 * 60;
  return Array.from({ length: n }, (_, i) =>
    versHeure(Math.round((debut + (i * (fin - debut)) / (n - 1)) / 5) * 5),
  );
}

// --- Mélange des sujets ------------------------------------------------------

export const CATEGORIES_SUJET = [
  {
    id: "conseil",
    poids: 4,
    consigne:
      "Conseil utile pour la clientèle visée (un problème concret qu'elle rencontre et comment le résoudre).",
  },
  {
    id: "demo",
    poids: 3,
    consigne:
      "Démonstration concrète du produit ou du service : une fonctionnalité réelle, montrée en situation.",
  },
  {
    id: "coulisses",
    poids: 2,
    consigne:
      "Coulisses, terrain ou pédagogie : comment on travaille, ce qu'on apprend, une notion expliquée simplement.",
  },
  {
    id: "offre",
    poids: 1,
    consigne:
      "Offre directe : ce que la marque propose, pour qui, et l'appel à l'action (sans promesse inventée).",
  },
] as const;

export type CategorieSujet = (typeof CATEGORIES_SUJET)[number]["id"];

// Cycle de 10 catégories respectant 40/30/20/10, bien réparties (tourniquet
// pondéré « lisse ») : conseil, demo, coulisses, conseil, …
export const CYCLE_SUJETS: CategorieSujet[] = (() => {
  const total = CATEGORIES_SUJET.reduce((s, c) => s + c.poids, 0);
  const courant = CATEGORIES_SUJET.map(() => 0);
  const cycle: CategorieSujet[] = [];
  for (let i = 0; i < total; i++) {
    CATEGORIES_SUJET.forEach((c, j) => (courant[j] += c.poids));
    const choisi = courant.indexOf(Math.max(...courant));
    courant[choisi] -= total;
    cycle.push(CATEGORIES_SUJET[choisi].id);
  }
  return cycle;
})();

// Catégories des k sujets d'un jour. Le cycle continue d'un jour à l'autre
// (3 sujets par jour : sur 10 jours, 12 conseils, 9 démos, 6 coulisses, 3 offres).
export function melangeDuJour(jour: string, k: number): CategorieSujet[] {
  const numero = Math.floor(Date.parse(`${jour}T00:00:00Z`) / 86_400_000);
  const depart =
    (((numero * k) % CYCLE_SUJETS.length) + CYCLE_SUJETS.length) %
    CYCLE_SUJETS.length;
  return Array.from(
    { length: k },
    (_, i) => CYCLE_SUJETS[(depart + i) % CYCLE_SUJETS.length],
  );
}

// --- Heure de Paris ----------------------------------------------------------

function partiesParis(instant: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: FUSEAU,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(instant)
      .map((x) => [x.type, x.value]),
  );
  return {
    jour: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

export const jourParis = (instant = new Date()) => partiesParis(instant).jour;
export const minutesParis = (instant = new Date()) =>
  partiesParis(instant).minutes;

// « 2026-10-01 » + « 08:30 » (heure de Paris) → instant UTC.
export function instantParis(jour: string, heure: string): Date {
  const [a, m, j] = jour.split("-").map(Number);
  const cible = Date.UTC(a, m - 1, j, 0, 0) + versMinutes(heure) * 60_000;
  let t = cible;
  for (let i = 0; i < 2; i++) {
    const vu = partiesParis(new Date(t));
    const [va, vm, vj] = vu.jour.split("-").map(Number);
    const ecart = Date.UTC(va, vm - 1, vj, 0, 0) + vu.minutes * 60_000 - cible;
    t -= ecart;
  }
  return new Date(t);
}

// --- Plan du jour ------------------------------------------------------------

export type Creneau = {
  plateforme: string;
  marche: string;
  heure: string;
  quand: string;
  sujet: number;
};

// Créneaux restant à planifier aujourd'hui pour chaque réseau pilotable (et
// chaque marché : une page en Italie, une autre en France…). Un même sujet
// par heure (décliné sur tous les réseaux et dans chaque langue), des sujets
// différents d'une heure à l'autre. L'heure est l'heure locale du marché.
// Un compte qui publie aussi dans d'autres langues reçoit un post de plus :
// une langue par jour à tour de rôle, sur un créneau libre, avec le même
// sujet que son post du jour (adapté au pays).
// Les heures passées (ou dans moins de 5 min) sont ignorées : pilote activé
// en cours de journée.
export function planDuJour(
  canaux: (string | Canal)[],
  rythme: unknown,
  creneaux: string[],
  jour: string,
  maintenant = new Date(),
): { heures: string[]; creneaux: Creneau[] } {
  const vus = new Set<string>();
  const liste = canaux
    .map((c) =>
      typeof c === "string"
        ? { plateforme: c, marche: MARCHE_DEFAUT, en_plus: [] as string[] }
        : {
            plateforme: c.plateforme,
            marche: marcheDe(c.marche).id,
            en_plus: c.en_plus ?? [],
          },
    )
    .filter((c) => {
      const cle = `${c.plateforme}|${c.marche}`;
      if (vus.has(cle) || !estPilotable(c.plateforme)) return false;
      // Réseau mis à 0 post ce jour-là (mode croissance).
      if (rythme && typeof rythme === "object" && (rythme as Rythme)[c.plateforme] === 0) return false;
      vus.add(cle);
      return true;
    });
  const limite = maintenant.getTime() + 5 * 60_000;
  const quand = (heure: string, marche: string) =>
    new Date(
      instantParis(jour, heure).getTime() + marcheDe(marche).decalage * 60_000,
    );
  const brut: {
    plateforme: string;
    marche: string;
    heure: string;
    quand: Date;
    // Heure du post dont on reprend le sujet (post en plus, autre langue).
    source?: string;
  }[] = liste.flatMap(({ plateforme, marche }) =>
    heuresDuJour(postsParJour(rythme, plateforme), creneaux)
      .map((heure) => ({
        plateforme,
        marche,
        heure,
        quand: quand(heure, marche),
      }))
      .filter((c) => c.quand.getTime() > limite),
  );
  const tous = normaliserCreneaux(creneaux);
  for (const c of liste) {
    const dedies = liste
      .filter((x) => x.plateforme === c.plateforme)
      .map((x) => x.marche);
    // Environ 80 % de posts en français (décision de Younes du 05/12/2026) :
    // le post en langue étrangère ne part que tous les `pas` jours, selon le
    // nombre de posts français du réseau (1 par jour → un jour sur 4).
    const pas = pasLangueEnPlus(postsParJour(rythme, c.plateforme));
    if (numeroJour(jour) % pas !== 0) continue;
    const marche = langueDuJour(c.en_plus, jour, dedies, pas);
    if (!marche) continue;
    const prises = heuresDuJour(postsParJour(rythme, c.plateforme), creneaux);
    const libres = tous.filter((h) => !prises.includes(h));
    const heure =
      libres.at(-1) ??
      versHeure(
        Math.min(versMinutes(prises.at(-1) ?? "18:30") + 90, 21 * 60 + 30),
      );
    const instant = quand(heure, marche);
    if (instant.getTime() <= limite) continue;
    const source = brut.find(
      (b) =>
        b.plateforme === c.plateforme && b.marche === c.marche && !b.source,
    )?.heure;
    brut.push({
      plateforme: c.plateforme,
      marche,
      heure,
      quand: instant,
      source,
    });
  }
  const heures = [
    ...new Set(brut.filter((c) => !c.source).map((c) => c.heure)),
  ].sort();
  return {
    heures,
    creneaux: brut.map((c) => ({
      plateforme: c.plateforme,
      marche: c.marche,
      heure: c.heure,
      quand: c.quand.toISOString(),
      sujet: heures.indexOf(c.source ?? c.heure),
    })),
  };
}

// --- Choix des sujets par l'IA ----------------------------------------------

export const REGLES_PILOTE =
  "Règles : pas de faux témoignage ni d'avis client inventé, pas de chiffre inventé (prix, statistiques, résultats), texte brut sans markdown.";

export function consigneSujets(p: {
  contexte: string | null;
  // Catégories classiques, ou piliers du mode croissance.
  categories: string[];
  titresRecents: string[];
  apprentissage?: string | null;
  jour: string;
  ferie?: string | null;
  // Veille du jour (sujets d'actualité de la clientèle, mots, hashtags).
  tendances?: string | null;
  croissance?: boolean;
}) {
  const types: readonly { id: string; consigne: string }[] = p.croissance ? PILIERS_CROISSANCE : CATEGORIES_SUJET;
  const lignes = p.categories
    .map((c, i) => `${i + 1}. ${types.find((x) => x.id === c)?.consigne}`)
    .join("\n");
  const recents = p.titresRecents
    .slice(0, 80)
    .map((t) => `- ${t}`)
    .join("\n");
  return `Tu es le responsable éditorial des réseaux sociaux de cette entreprise. Choisis les ${p.categories.length} sujets de publication du ${p.jour}.

${p.contexte ? `Contexte de la marque (source fiable) :\n${p.contexte.slice(0, 5000)}\n` : ""}
Un sujet par ligne, dans cet ordre et de ce type :
${lignes}
${recents ? `\nSujets déjà traités ces 30 derniers jours (ne les répète pas, ni sous une autre formulation) :\n${recents}\n` : ""}${
    p.apprentissage
      ? `\nCe qui marche le mieux d'après les résultats passés (inspire-t'en) :\n${p.apprentissage.slice(0, 1500)}\n`
      : ""
  }${p.ferie ? `\nCalendrier : ${p.ferie}. Tu peux t'en servir pour un sujet de saison, sans obligation.\n` : ""}${
    p.tendances
      ? `\nTendances de la semaine dans le domaine (veille web) :\n${p.tendances.slice(0, 2000)}\nAu moins un sujet sur deux part de l'une de ces tendances : relie-la à une vraie fonctionnalité de la marque, avec les mots de la cible, sans inventer de chiffre.\n`
      : ""
  }
${
  p.croissance
    ? `Les ${p.categories.length} sujets doivent être tous différents et parler du quotidien de la clientèle de cette marque (ses chantiers, ses clients, son argent, ses papiers, son métier), pas du logiciel : seuls les sujets « Démonstration » et « Offre » parlent du produit. Objectif : des sujets que la clientèle a envie d'enregistrer, de partager à un collègue ou de commenter.
Titre = l'accroche que verra le public : 8 mots au plus, sans nom de marque, avec un chiffre, une erreur, une question ou « POV : », dans les mots du terrain. Jamais de jargon technique (chiffrement, API, ERP, webhook, cloud, SaaS, Open Banking…).`
    : `Les ${p.categories.length} sujets doivent être tous différents, concrets et propres à cette marque (ses vraies fonctionnalités, sa vraie clientèle).`
}
${REGLES_PILOTE}
Réponds UNIQUEMENT par un objet JSON valide, sans texte autour :
{"sujets": [{"titre": "titre court (6 à 10 mots)", "consigne": "angle, accroche et appel à l'action en 1 à 3 phrases"}]}`;
}

// Jours fériés (liste Nager.Date : [{date, localName}]) : celui du jour, sinon
// le prochain dans les 3 jours. null s'il n'y en a pas ou si la liste est illisible.
export function ferieProche(liste: unknown, jour: string): string | null {
  if (!Array.isArray(liste)) return null;
  const base = Date.parse(`${jour}T00:00:00Z`);
  for (const f of liste) {
    const date = typeof f?.date === "string" ? f.date : "";
    const nom = typeof f?.localName === "string" ? f.localName : "";
    const ecart = Math.round(
      (Date.parse(`${date}T00:00:00Z`) - base) / 86_400_000,
    );
    if (!nom || Number.isNaN(ecart) || ecart < 0 || ecart > 3) continue;
    return ecart === 0
      ? `aujourd'hui, c'est ${nom} (jour férié)`
      : `${nom} (jour férié) dans ${ecart} jour${ecart > 1 ? "s" : ""}`;
  }
  return null;
}

const cle = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^\p{L}\p{N}]+/gu, "");

const schemaSujets = z.object({
  sujets: z
    .array(
      z
        .object({ titre: z.string().catch(""), consigne: z.string().catch("") })
        .catch({ titre: "", consigne: "" }),
    )
    .catch([]),
});

export type Sujet = { titre: string; consigne: string };

// Lit la réponse de l'IA : exactement k sujets distincts, jamais un titre des
// 30 derniers jours (ni, en mode croissance, un titre en jargon technique).
// null si la réponse est inutilisable (réessai plus tard).
export function lireSujets(
  reponse: string,
  k: number,
  titresRecents: string[] = [],
  croissance = false,
): Sujet[] | null {
  const debut = reponse.indexOf("{");
  const fin = reponse.lastIndexOf("}");
  if (debut === -1 || fin <= debut || k <= 0) return null;
  let brut: z.infer<typeof schemaSujets>;
  try {
    brut = schemaSujets.parse(JSON.parse(reponse.slice(debut, fin + 1)));
  } catch {
    return null;
  }
  const vus = new Set(titresRecents.map(cle));
  const sujets: Sujet[] = [];
  for (const s of brut.sujets) {
    const titre = s.titre
      .replace(/[*_#`]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const consigne = s.consigne
      .replace(/[*_#`]/g, "")
      .trim()
      .slice(0, 1200);
    if (!titre || vus.has(cle(titre))) continue;
    if (croissance && jargonDans(titre).length) continue;
    vus.add(cle(titre));
    sujets.push({ titre, consigne: consigne || titre });
  }
  return sujets.length >= k ? sujets.slice(0, k) : null;
}

// Tâches prêtes à enregistrer : un sujet par heure, décliné sur chaque réseau
// et dans chaque marché (le titre reste en français, le texte sera écrit dans
// la langue du marché). Mode croissance : le pilier de chaque sujet et ce qui
// en découle (carrousel, Trial Reel) sont enregistrés avec la tâche.
export function tachesDuJour(
  creneaux: Creneau[],
  sujets: Sujet[],
  categories: string[],
  croissance = false,
  // Test de stratégies (14 jours) : la stratégie du jour est notée sur chaque
  // tâche, avec sa catégorie, pour comparer les résultats ensuite.
  strategie: string | null = null,
) {
  // Mode croissance : Instagram en carrousels seulement ; TikTok en carrousels,
  // avec une vidéo au plus un jour sur deux (décision du 05/11/2026).
  let videosTiktok = 0;
  const gardes = croissance
    ? creneaux.filter((c) => c.plateforme !== "instagram" || pilier(categories[c.sujet])?.format === "carrousel")
    : creneaux;
  return gardes.map((c) => {
    const s = sujets[c.sujet];
    const categorie = categories[c.sujet];
    if (croissance) {
      const jour = new Date(c.quand).toISOString().slice(0, 10);
      const video = c.plateforme === "tiktok" && pilier(categorie)?.format === "video" && videoTiktokPermise(jour) && videosTiktok++ === 0;
      const forcer = c.plateforme === "tiktok" && !video;
      return {
        plateforme: c.plateforme,
        marche: c.marche,
        titre: s.titre,
        consigne: `${s.consigne}\n\n${consigneCroissance(categorie)}\n${REGLES_PILOTE}`,
        planifiee_pour: c.quand,
        resultat: { ...resultatCroissance(categorie, c.plateforme, forcer), ...(strategie && { strategie }) },
      };
    }
    const type = CATEGORIES_SUJET.find((x) => x.id === categorie);
    return {
      plateforme: c.plateforme,
      marche: c.marche,
      titre: s.titre,
      consigne: `${s.consigne}\n\nType de publication : ${type?.consigne ?? ""}\n${REGLES_PILOTE}`,
      planifiee_pour: c.quand,
      ...(strategie && { resultat: { strategie, categorie } }),
    };
  });
}

// --- LinkedIn : un sujet à part, toujours une fonction de l'outil -----------
// Accord de Younes du 04/12/2026 : sur LinkedIn, seuls les posts qui annoncent
// une fonction concrète ont pris (« Nouveau : analyse IA des appels d'offres »,
// 54 vues contre 1 à 10 pour les conseils). LinkedIn ne reprend donc plus le
// sujet des autres réseaux : il présente, à tour de rôle, une fonction réelle.
export const FONCTIONS_LINKEDIN: Sujet[] = [
  {
    titre: "Nouveau : l'IA lit vos dossiers d'appels d'offres",
    consigne: "Annonce la fonction d'analyse IA des appels d'offres : on dépose le PDF du dossier (DCE, CCTP, règlement), on obtient la synthèse, les exigences et la liste des pièces à fournir.",
  },
  {
    titre: "Votre devis dicté à la voix, depuis le chantier",
    consigne: "Présente la fonction Devis IA : on dicte le chantier à voix haute, l'IA prépare les lignes du devis, on ajuste et on envoie le PDF au client.",
  },
  {
    titre: "Le suivi de chantier en photos, au même endroit",
    consigne: "Présente le suivi de chantier en photos datées : chaque étape photographiée sur le chantier est rangée avec le chantier, prête à montrer au client.",
  },
  {
    titre: "Facture électronique : vos factures déjà au bon format",
    consigne: "Présente la facturation de l'outil et le format Factur-X de la facture électronique, tel que la fiche de la marque le décrit.",
  },
  {
    titre: "Le compte rendu de chantier fait en quelques gestes",
    consigne: "Présente la fonction de compte rendu de chantier de l'outil, telle que la fiche de la marque la décrit : ce qu'on note sur place, ce que reçoit le client.",
  },
  {
    titre: "Vos devis partent d'un modèle, plus d'une page blanche",
    consigne: "Présente les modèles de devis de l'outil : on part d'un modèle de son métier au lieu de tout réécrire.",
  },
];

export function sujetLinkedin(jour: string): Sujet {
  const numero = Math.floor(Date.parse(`${jour}T00:00:00Z`) / 86_400_000);
  return FONCTIONS_LINKEDIN[((numero % FONCTIONS_LINKEDIN.length) + FONCTIONS_LINKEDIN.length) % FONCTIONS_LINKEDIN.length];
}

// Remplace le sujet des posts LinkedIn du jour (toutes langues : le post en
// langue étrangère reste la même fonction) par la fonction du jour.
export function avecSujetLinkedin<T extends { plateforme: string; titre: string; consigne: string }>(taches: T[], jour: string): T[] {
  const s = sujetLinkedin(jour);
  return taches.map((t) =>
    t.plateforme === "linkedin" ? { ...t, titre: s.titre, consigne: `${s.consigne}\n\nType de publication : annonce d'une fonction concrète de l'outil.\n${REGLES_PILOTE}` } : t,
  );
}

// Part visée de posts en français : 80 %. Avec n posts français par jour, un
// post étranger tous les `pas` jours donne n·pas / (n·pas + 1) ≥ 80 %.
export const pasLangueEnPlus = (n: number) => Math.max(1, Math.ceil(4 / Math.max(1, n)));
export const numeroJour = (jour: string) => Math.floor(Date.parse(`${jour}T00:00:00Z`) / 86_400_000);
