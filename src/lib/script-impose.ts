// Script de voix off imposé par l'utilisateur (outil MCP agent_creer_publication,
// champ script_voix_off) : la vidéo « papier découpé » dit ce texte MOT POUR MOT,
// sans passer par l'IA scénariste. Le script est rangé dans la consigne de la
// publication, entre deux repères, avant le sujet (la consigne est coupée à
// 4 000 caractères en base : le script passe en premier).
import { NOMS_ICONES_DECOUPE } from "./decoupe-icones";
import type { PlanHistoire } from "./decoupe-script";

export const DEBUT_SCRIPT = "[SCRIPT VOIX OFF IMPOSÉ — à dire mot pour mot]";
export const FIN_SCRIPT = "[FIN DU SCRIPT]";
export const LONGUEUR_MAX_SCRIPT = 3000;

export function consigneAvecScript(sujet: string, script: string | null | undefined) {
  const s = (script ?? "").trim().slice(0, LONGUEUR_MAX_SCRIPT);
  if (!s) return sujet;
  return `${DEBUT_SCRIPT}\n${s}\n${FIN_SCRIPT}\n\n${sujet}`;
}

export function scriptImpose(consigne: string | null | undefined): string | null {
  if (!consigne) return null;
  const debut = consigne.indexOf(DEBUT_SCRIPT);
  if (debut === -1) return null;
  const reste = consigne.slice(debut + DEBUT_SCRIPT.length);
  const fin = reste.indexOf(FIN_SCRIPT);
  const texte = (fin === -1 ? reste : reste.slice(0, fin)).trim();
  return texte.length >= 3 ? texte : null;
}

// Le sujet seul (sans le script), pour les consignes de rédaction du texte.
export function sujetSansScript(consigne: string) {
  const debut = consigne.indexOf(DEBUT_SCRIPT);
  const fin = consigne.indexOf(FIN_SCRIPT);
  if (debut === -1 || fin === -1) return consigne;
  return (consigne.slice(0, debut) + consigne.slice(fin + FIN_SCRIPT.length)).trim();
}

// Mot du texte → icône du papier découpé et photo Pexels (mots-clés anglais).
const THEMES: [RegExp, string, string][] = [
  [/peint|enduit|finition/i, "Star", "paint roller"],
  [/isol|pare-vapeur|vmc|condensation/i, "ShieldCheck", "insulation installer"],
  [/électri|electri|câble|gaine/i, "Zap", "electrician"],
  [/plomb|réseau|saignée|tuyau/i, "Wrench", "plumber"],
  [/toit|charpente|couverture|pluie|bâch/i, "House", "roofer"],
  [/plancher|dalle|étai/i, "Layers", "concrete slab"],
  [/mur|chaînage|parpaing|brique/i, "Building2", "brick wall"],
  [/fondation|béton|acier|terrass/i, "Construction", "concrete foundation"],
  [/sol\b|terrain|étude/i, "Mountain", "soil"],
  [/risque|attention|jamais|danger/i, "TriangleAlert", "hard hat"],
  [/solution|bonne|on respecte|prévoyez/i, "Check", "construction worker"],
];

function theme(texte: string): { icone: string; photo: string } {
  for (const [re, icone, photo] of THEMES) {
    if (re.test(texte) && NOMS_ICONES_DECOUPE.includes(icone)) return { icone, photo };
  }
  return { icone: "HardHat", photo: "construction worker" };
}

const MAX_PHRASE = 80; // la phrase s'affiche en gros sur l'écran : courte

// Coupe un paragraphe en phrases courtes (fin de phrase, deux-points, puis
// virgule si besoin) ; un morceau trop court est collé au suivant.
export function morceaux(paragraphe: string): string[] {
  const bruts = paragraphe
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?:;])\s+/)
    .flatMap((p) => {
      if (p.length <= MAX_PHRASE) return [p];
      const parts: string[] = [];
      let cur = "";
      for (const bout of p.split(/(?<=,)\s+/)) {
        if (cur && (cur + " " + bout).length > MAX_PHRASE) {
          parts.push(cur);
          cur = bout;
        } else cur = cur ? `${cur} ${bout}` : bout;
      }
      if (cur) parts.push(cur);
      return parts;
    })
    .filter(Boolean);
  // Un morceau trop court (« Solution : ») est collé au SUIVANT ; le dernier, au précédent.
  const out: string[] = [];
  let attente = "";
  for (const b of bruts) {
    const m = attente ? `${attente} ${b}` : b;
    if (m.length < 20) attente = m;
    else {
      out.push(m);
      attente = "";
    }
  }
  if (attente) {
    if (out.length) out[out.length - 1] = `${out[out.length - 1]} ${attente}`;
    else out.push(attente);
  }
  return out;
}

const court = (t: string, n: number) => (t.length <= n ? t : t.slice(0, n).replace(/\s+\S*$/, "") + "…");

// Plans du papier découpé, un par phrase courte ; le titre du journal est le
// début du paragraphe (« ÉTAPE UN, LE SOL »), l'extrait le paragraphe entier.
export function plansImposes(script: string): PlanHistoire[] {
  const paragraphes = script.split(/\n\s*\n|\n(?=\s*\S)/).map((p) => p.trim()).filter(Boolean);
  return paragraphes
    .flatMap((par) => {
      const premiere = par.split(/(?<=[.!?:])\s+/)[0].replace(/[\s.!?:]+$/, "");
      const titre = (premiere.length <= 34 ? premiere : premiere.split(/\s+/).slice(0, 4).join(" ")).replace(/\*/g, "").toUpperCase();
      const extrait = court(par.replace(/\*/g, ""), 95);
      return morceaux(par).map((phrase) => {
        // Le thème vient du titre de l'étape d'abord (« Le sol »), puis du paragraphe.
        const { icone, photo } = theme(premiere).icone !== "HardHat" ? theme(premiere) : theme(`${par} ${phrase}`);
        return { titre: court(titre, 36), extrait, phrase, icones: [icone, undefined] as [string, string?], recherche_photo: photo };
      });
    })
    .slice(0, 24);
}
