import { nettoyerPost, reglesReseau, sansHashtagsSiGroupe, sansLienSiReseau } from "./texte";
import { nettoyerHashtags } from "./tendances";
import { estCroissance, estSansPub, reglesCroissance } from "./croissance";
import { nomPlateforme } from "./plateformes";
import { decorMarche, marcheDe, reglesMarche, systemeMarche } from "./marches";
import { clesGemini } from "./voix.server";
import { marquesEtrangeres } from "./marque";

// Cerveau de l'agent : NVIDIA NIM (API compatible OpenAI).
const NVIDIA_URL = "https://integrate.api.nvidia.com/v1/chat/completions";
// NVIDIA retire régulièrement des modèles (réponse 404/410) : on essaie une
// liste dans l'ordre et on passe au suivant si l'un a disparu.
// NVIDIA_MODELE (variable Vercel) permet d'en imposer un en tête de liste.
// Ordre : les plus rapides d'abord (la rédaction se fait en direct).
// Mesuré en production : gpt-oss-20b répond en 3 à 6 s ; deepseek-v4.1-flash
// dépasse 45 s.
// 21/11/2026 : gpt-oss-20b, nemotron-70b et deepseek-v4.1-flash répondent
// 410 (retirés, écartés en quelques millisecondes) ; gemma-4-31b, plus lent,
// passe en dernier pour garder tout le temps restant.
const MODELES = [
  "openai/gpt-oss-20b",
  "nvidia/llama-3.1-nemotron-70b-instruct",
  "deepseek-ai/deepseek-v4.1-flash",
  "google/gemma-4-31b-it",
];

const MODELE_DISPARU = new Set([404, 410]);
// Délai laissé à un modèle avant de passer au suivant : proportionnel à la
// longueur demandée (un script vidéo ou une stratégie prend plus de temps
// qu'un post).
const delaiMax = (maxTokens: number) => Math.min(150_000, 30_000 + maxTokens * 25);
// Modèles retirés par NVIDIA (404/410) : écartés le temps de vie du serveur.
// Un modèle seulement lent n'est PAS écarté : il sert encore aux demandes courtes.
const retires = new Set<string>();

// Lue au moment de la requête : une variable « Sensible » Vercel n'existe pas
// pendant le build. `agentialive` est le nom sous lequel la clé a été
// enregistrée dans Vercel ; NVIDIA_API_KEY reste le nom recommandé.
function cleNvidia() {
  return process.env.NVIDIA_API_KEY || process.env.agentialive || "";
}

const CONSIGNES_TYPE: Record<string, string> = {
  publication:
    "Rédige une publication prête à poster. Adapte la longueur, le ton et les hashtags à la plateforme. N'ajoute rien d'autre que le texte à publier.",
  reponse:
    "Rédige une réponse courte, polie et utile à un commentaire ou un message. Reste naturel, sans ton robotique.",
  prospection:
    "Rédige un premier message de prospection court et personnalisé : une accroche, la valeur proposée, une question ouverte. Pas de formule agressive.",
  relance:
    "Rédige une relance courte et courtoise, qui rappelle le premier message sans insister lourdement.",
  appareil:
    "Décris, étape par étape, les actions précises à effectuer sur l'appareil pour accomplir la consigne.",
  autre: "Accomplis la consigne de la façon la plus utile possible.",
};

// `marche` : langue et pays du compte visé (« it-IT »…) ; France par défaut.
export type Consigne = { type: string; plateforme: string | null; titre: string; consigne: string; marche?: string | null };

const SYSTEME =
  "Tu es l'assistant marketing et commercial d'un entrepreneur français. Tu écris en français, de façon naturelle et concrète. Tu ne réponds qu'avec le contenu demandé, sans commentaire autour, sans guillemets englobants.";

function appelNvidia(cle: string, modele: string, systeme: string, demande: string, maxTokens: number, delai: number) {
  return fetch(NVIDIA_URL, {
    method: "POST",
    // Délai entier obligatoire : un délai à virgule (« reste / 2 ») fait
    // échouer l'appel aussitôt (ERR_OUT_OF_RANGE).
    signal: AbortSignal.timeout(Math.floor(delai)),
    headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: modele,
      temperature: 0.7,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: systeme },
        { role: "user", content: demande },
      ],
    }),
  });
}

// --- Gemini (Google AI Studio, offre gratuite) --------------------------------
// Rapide et fiable sur les réponses longues (script vidéo, calendrier) : il
// passe en premier pour celles-ci, et sert de secours pour le reste.
const GEMINI = "https://generativelanguage.googleapis.com/v1beta";
let modelesGemini: string[] | null = null;

// Rang d'un modèle : version la plus récente, « flash » complet avant « lite »,
// version stable avant « preview ».
function rangGemini(nom: string) {
  const version = Number(nom.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0);
  return version * 10 - (nom.includes("lite") ? 3 : 0) - (/preview|exp/.test(nom) ? 1 : 0);
}

// Les noms de modèles changent souvent : on demande la liste à Google plutôt
// que de les écrire en dur.
export async function listerGemini(cle: string) {
  if (modelesGemini) return modelesGemini;
  const r = await fetch(`${GEMINI}/models?pageSize=200`, { headers: { "x-goog-api-key": cle }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) throw new Error(`Gemini : liste des modèles indisponible (${r.status}).`);
  const json = (await r.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  modelesGemini = (json.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name)
    .filter((n) => /gemini-[\d.]+-flash/.test(n) && !/tts|image|audio|live|embed|thinking|native/.test(n))
    .sort((a, b) => rangGemini(b) - rangGemini(a))
    .slice(0, 6); // les « lite » en fin de liste : plus disponibles quand Google sature
  return modelesGemini;
}

// `images` : captures d'écran (ou extraits audio) jointes à la demande
// (Gemini seulement) ; `legende` : texte placé juste avant le fichier, pour
// que l'IA sache de quel fichier on parle.
export type ImageJointe = { mime: string; donnees: string; legende?: string };

// Modèles Gemini à court de quota (429) : écartés 10 min, les suivants de la
// liste répondent (la version la plus récente sature souvent la première).
const quotaEpuise = new Map<string, number>();

async function demanderGemini(cle: string, systeme: string, demande: string, echeance: number, images: ImageJointe[] = [], delaiModele = 40_000) {
  let derniere = "Gemini n'a pas répondu.";
  // Quota épuisé noté par clé (chaque compte Google a ses propres limites).
  const q = (m: string) => `${cle.slice(-6)}:${m}`;
  const modeles = (await listerGemini(cle)).filter((m) => (quotaEpuise.get(q(m)) ?? 0) < Date.now());
  // Surcharge (503) : un second essai sur le premier modèle, après une courte
  // pause, avant de passer aux suivants.
  const essais = modeles.length ? [modeles[0], ...modeles] : [];
  for (const [i, modele] of essais.entries()) {
    if ((quotaEpuise.get(q(modele)) ?? 0) >= Date.now()) continue;
    if (i === 1) await new Promise((r) => setTimeout(r, 2500));
    const reste = echeance - Date.now();
    if (reste < 5_000) break;
    const debut = Date.now();
    try {
      const r = await fetch(`${GEMINI}/${modele}:generateContent`, {
        method: "POST",
        // Un modèle qui ne répond pas ne doit pas prendre tout le temps des
        // suivants (≈ 7 s d'habitude, 30 s pour une longue réponse ; plus pour
        // une écoute de longue vidéo : `delaiModele`).
        signal: AbortSignal.timeout(Math.floor(Math.min(delaiModele, delaiModele > 40_000 ? reste : Math.max(20_000, reste / 2), reste))),
        headers: { "x-goog-api-key": cle, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systeme }] },
          contents: [{ role: "user", parts: [...images.flatMap((i) => [...(i.legende ? [{ text: i.legende }] : []), { inlineData: { mimeType: i.mime, data: i.donnees } }]), { text: demande }] }],
          generationConfig: { temperature: 0.7 },
        }),
      });
      console.info("Gemini", modele, r.status, Date.now() - debut, "ms");
      if (!r.ok) {
        derniere = `Gemini a refusé la demande (${r.status}).`;
        if (r.status === 429) quotaEpuise.set(q(modele), Date.now() + 10 * 60_000);
        continue;
      }
      const json = (await r.json()) as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] };
      // Réponse coupée : modèle suivant.
      if (json.candidates?.[0]?.finishReason === "MAX_TOKENS") {
        derniere = "Réponse de Gemini incomplète.";
        continue;
      }
      const texte = (json.candidates?.[0]?.content?.parts ?? [])
        .filter((p) => !p.thought)
        .map((p) => p.text ?? "")
        .join("")
        .trim();
      if (texte) return texte;
      derniere = "Réponse vide de Gemini.";
    } catch {
      derniere = "Gemini a mis trop de temps à répondre.";
    }
  }
  throw new Error(derniere);
}

async function demanderNvidia(cle: string, systeme: string, demande: string, maxTokens: number, echeance: number) {
  // Chaque modèle a au plus la moitié du temps restant : un modèle lent ne
  // doit pas empêcher d'essayer les suivants.
  const modeles = [process.env.NVIDIA_MODELE, ...MODELES].filter((m): m is string => Boolean(m) && !retires.has(m!));
  let derniereErreur = "L'IA NVIDIA n'a pas répondu à temps. Réessayez.";
  for (const [n, modele] of modeles.entries()) {
    const reste = echeance - Date.now();
    if (reste < 5_000) break;
    const debut = Date.now();
    // Le dernier modèle n'a plus personne derrière lui : il garde tout le temps restant.
    const dernier = n === modeles.length - 1;
    let r: Response;
    try {
      r = await appelNvidia(cle, modele, systeme, demande, maxTokens, Math.min(delaiMax(maxTokens), dernier ? reste : Math.max(25_000, reste / 2), reste));
    } catch {
      console.warn("NVIDIA : trop lent, modèle suivant", modele, Date.now() - debut, "ms");
      derniereErreur = "L'IA a mis trop de temps à répondre. Réessayez dans un instant.";
      continue;
    }
    console.info("NVIDIA", modele, r.status, Date.now() - debut, "ms");
    if (MODELE_DISPARU.has(r.status)) {
      retires.add(modele);
      continue;
    }
    if (!r.ok) {
      const detail = (await r.text()).slice(0, 300);
      console.error("NVIDIA", r.status, detail);
      derniereErreur = `L'IA NVIDIA a refusé la demande (${r.status}).`;
      if (r.status === 401 || r.status === 403) break; // clé invalide : inutile d'insister
      continue;
    }
    const json = (await r.json()) as { choices?: { message?: { content?: string | null }; finish_reason?: string | null }[] };
    // Réponse coupée faute de place (« Con la geolocal… ») : jamais
    // enregistrée comme un post, on essaie le modèle suivant.
    if (json.choices?.[0]?.finish_reason === "length") {
      console.warn("NVIDIA : réponse coupée, modèle suivant", modele);
      derniereErreur = "Réponse de l'IA incomplète.";
      continue;
    }
    // Les modèles « à raisonnement » renvoient parfois leur réflexion entre
    // balises <think> : on ne garde que la réponse.
    const texte = json.choices?.[0]?.message?.content?.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (texte) return texte;
    // Réponse vide (souvent : tout le budget passé à « réfléchir ») : modèle suivant.
    console.warn("NVIDIA : réponse vide", modele);
    derniereErreur = "Réponse vide de l'IA.";
  }
  throw new Error(derniereErreur);
}

// Dernier échec de chaque fournisseur (durée de vie du serveur).
const derniereEchec = { nvidia: 0, gemini: 0 };

// Appel générique à l'IA : NVIDIA et Gemini, chacun en secours de l'autre.
// Les réponses longues (≥ 1500 jetons) passent d'abord par Gemini, plus
// rapide sur ce type de demande. `delaiTotal` borne l'ensemble des essais
// pour rester sous la limite d'exécution de Vercel.
export async function demanderIA(
  demande: string,
  options: { systeme?: string; maxTokens?: number; delaiTotal?: number; gemini?: "d'abord" | "secours"; images?: ImageJointe[]; delaiModele?: number } = {},
) {
  const maxTokens = options.maxTokens ?? 800;
  const systeme = options.systeme ?? SYSTEME;
  const echeance = Date.now() + (options.delaiTotal ?? 170_000);
  const cleN = cleNvidia();
  // Plusieurs clés Gemini possibles (GEMINI_API_KEY, _2, _3) : la suivante
  // prend le relais quand une clé est saturée.
  const clesG = clesGemini();
  const cleG = clesG[0] ?? "";
  if (!cleN && !cleG) throw new Error("Aucune clé d'IA (NVIDIA ou Gemini) dans les variables Vercel.");

  const nvidia = (fin: number) => demanderNvidia(cleN, systeme, demande, maxTokens, fin);
  const images = options.images ?? [];
  const gemini = async (fin: number) => {
    let derniere: unknown = null;
    for (const cle of clesG) {
      try {
        return await demanderGemini(cle, systeme, demande, fin, images, options.delaiModele);
      } catch (e) {
        derniere = e;
        if (Date.now() > fin - 5_000) break;
      }
    }
    throw derniere instanceof Error ? derniere : new Error("Gemini n'a pas répondu.");
  };
  // Avec des captures d'écran, seul Gemini sait les lire.
  if (images.length && !cleG) throw new Error("La lecture des captures d'écran demande la clé Gemini (variable GEMINI_API_KEY).");
  // Un fournisseur qui vient d'échouer (NVIDIA saturé la nuit, Gemini en
  // 503) passe en second pendant 15 min : inutile de perdre une minute à
  // chaque demande.
  const enPanne = (f: typeof gemini) => Date.now() - (f === gemini ? derniereEchec.gemini : derniereEchec.nvidia) < 15 * 60_000;
  let ordre = images.length ? [gemini] : (options.gemini ?? (maxTokens >= 1500 ? "d'abord" : "secours")) === "d'abord" ? [gemini, nvidia] : [nvidia, gemini];
  if (ordre.length === 2 && enPanne(ordre[0]) && !enPanne(ordre[1])) ordre = [ordre[1], ordre[0]];
  const essais = ordre.filter((f) => (f === gemini ? cleG : cleN));

  let erreur: unknown = null;
  for (const [i, essai] of essais.entries()) {
    // Le premier fournisseur garde au plus 60 % du temps : s'il rame (NVIDIA
    // saturé, tous ses modèles trop lents), le second doit encore avoir le
    // temps de répondre, sinon la demande échoue à chaque passage.
    const fin = i === 0 && essais.length > 1 ? Math.min(echeance, Date.now() + Math.max(20_000, (echeance - Date.now()) * 0.6)) : echeance;
    try {
      return await essai(fin);
    } catch (e) {
      erreur = e;
      if (essai === gemini) derniereEchec.gemini = Date.now();
      else derniereEchec.nvidia = Date.now();
      console.warn("IA : bascule vers l'autre fournisseur", e instanceof Error ? e.message : e);
    }
  }
  throw erreur instanceof Error ? erreur : new Error("L'IA n'a pas répondu. Réessayez.");
}

// Règles de rédaction quand on connaît la marque : on écrit POUR elle, à
// partir de ce que son site dit réellement.
const REGLES_MARQUE = `Règles impératives :
- Tu écris pour cette marque précise : nomme-la, et fais la promotion de SON offre (pas d'un produit générique).
- Chaque post met en avant UNE fonctionnalité ou UN bénéfice réel de la fiche, avec un exemple concret tiré de la vie de la clientèle visée.
- N'utilise que les faits de la fiche. N'invente AUCUN chiffre, pourcentage, témoignage, nom de client, étude de cas ou garantie qui n'y figure pas.
- Ne décris JAMAIS le fonctionnement d'une fonctionnalité au-delà de ce que dit la fiche : pas d'exemple de résultat inventé (quantités, corrections automatiques, validations, avenants) ; reste sur le bénéfice et sur ce que la fiche affirme.
- Pas de promesse juridique ni de garantie (« 100 % conforme », « conformité garantie », « sans risque d'erreur ») : parle de ce que fait l'outil, pas de ce que la loi exige de toi.
- Prix : ne cite un prix que s'il figure dans la fiche, avec sa condition (« en paiement annuel »).
- Ne cite jamais un concurrent, même pour comparer.
- Première phrase = accroche concrète (une situation de chantier, une question, un POV), jamais le nom du site ni de la marque seul.
- Le post est un texte accompagné d'une image : si la consigne parle de vidéo, live, PDF ou infographie, transforme-la en post texte sur le même sujet.
- Première ligne = le titre que verra le public : précise et concrète, avec les mots de la clientèle (métier, problème de chantier), moins de 80 caractères, sans majuscules partout. Pas de formule creuse (« Découvrez… », « Révolutionnez… »).
- Hashtags : peu, mais choisis pour CE post, jamais la même liste d'un post à l'autre. Adapte-les au sujet (l'histoire racontée : le monument, le lieu, l'architecte), à la fonctionnalité présentée (le problème qu'elle règle : devis, facture, suivi de chantier…) et au client visé (son métier : plombier, électricien, maçon, peintre, architecte, gérant de PME…). Au plus UN hashtag large (#btp, #batiment, #chantier, #artisan, #construction) ; les autres sont précis. Prends dans la liste conseillée ceux qui collent au sujet, ceux que la cible emploie vraiment. Jamais de hashtag inventé, en anglais, avec une année ou au nom d'une fonctionnalité (pas de #DevisIA, #BTP2026, #ConstructionTech). Le nombre exact est donné par la règle du réseau.
- Texte brut prêt à publier : pas de markdown (ni astérisques, ni titres avec #), et ne recopie pas le titre interne en tête du post.`;

export async function rediger(t: Consigne, contexte?: string | null): Promise<string> {
  // Mode croissance : ses règles passent avant celles de la marque (contenu
  // utile d'abord, accroche courte, appel à l'engagement, premier commentaire).
  const enCroissance = estCroissance(t.consigne);
  const croissance = enCroissance ? `${reglesCroissance(t.plateforme, estSansPub(t.consigne))}\n` : "";
  // Sans publicité, plus de « promotion de l'offre » dans chaque post.
  const regles = enCroissance
    ? REGLES_MARQUE.replace(/- Tu écris pour cette marque précise[^\n]*\n- Chaque post met en avant[^\n]*\n/, "- Tu écris pour cette marque précise : sa clientèle, son ton, ses faits.\n")
    : REGLES_MARQUE;
  const texte = await demanderIA(
    [
      contexte ? `Fiche de la marque (source de vérité) :\n${contexte}\n\n${regles}\n${reglesReseau(t.plateforme, marcheDe(t.marche).langue)}\n${croissance}` : croissance,
      CONSIGNES_TYPE[t.type] ?? CONSIGNES_TYPE.autre,
      t.plateforme ? `Plateforme : ${nomPlateforme(t.plateforme)}.` : "",
      `Titre : ${t.titre}`,
      t.consigne ? `Consigne : ${t.consigne}` : "",
      // Marché étranger : tout le post dans la langue du pays.
      reglesMarche(t.marche),
    ]
      .filter(Boolean)
      .join("\n"),
    { systeme: systemeMarche(t.marche) },
  );
  // Une autre marque citée (ancienne fiche) : refusé, le moteur réécrit au
  // passage suivant (le titre ou la consigne peuvent aussi venir de l'erreur).
  const autres = marquesEtrangeres(`${t.titre}\n${t.consigne}\n${texte}`, contexte);
  if (autres.length) throw new Error(`le texte cite une autre marque (${autres.join(", ")})`);
  return sansHashtagsSiGroupe(nettoyerHashtags(sansLienSiReseau(nettoyerPost(texte, t.titre), t.plateforme), t.plateforme), t.plateforme);
}

// --- Images -------------------------------------------------------------------

// Format adapté à chaque réseau (tailles acceptées par FLUX : multiples de 64
// entre 768 et 1344).
const FORMATS: Record<string, [number, number]> = {
  instagram: [1024, 1024],
  facebook: [1344, 768],
  linkedin: [1344, 768],
  x: [1344, 768],
  threads: [1024, 1024],
  pinterest: [768, 1344],
  tiktok: [768, 1344],
  youtube: [1344, 768],
  google_business: [1344, 768],
  bluesky: [1344, 768],
  reddit: [1344, 768],
  snapchat: [768, 1344],
};

export function formatImage(plateforme: string | null) {
  return FORMATS[plateforme ?? ""] ?? [1024, 1024];
}

// Décrit en anglais (les modèles d'image le comprennent mieux) le visuel qui
// illustre la publication.
export async function promptImage(texte: string, plateforme: string | null, contexte?: string | null, marche?: string | null) {
  const prompt = await demanderIA(
    [
      "Write ONE English prompt for an AI image generator to illustrate this social media post.",
      "The image must show the REAL world of this brand's customers using the product or benefiting from it: the concrete setting, people and objects of the niche (use the 'Univers visuel' line of the brand context when present).",
      "Illustrate the precise feature or benefit the post talks about, as a realistic scene (e.g. a phone or tablet in the hands of the target customer, in their workplace).",
      "Avoid generic clichés: no holograms, no floating screens, no abstract AI brains, no corporate glass offices unless the niche is really about that.",
      "Style: authentic, realistic photography, natural light, suited to the platform. No text, no letters, no logos, no watermark. Max 90 words. Answer with the prompt only.",
      plateforme ? `Platform: ${nomPlateforme(plateforme)}` : "",
      decorMarche(marche),
      contexte ? `Brand context:\n${contexte}` : "",
      `Post:\n${texte}`,
    ]
      .filter(Boolean)
      .join("\n"),
    { systeme: "You are an expert art director. You answer with a single image prompt.", maxTokens: 1200 },
  );
  return prompt.replace(/^["'\s]+|["'\s]+$/g, "");
}

const IMAGE_URL = "https://ai.api.nvidia.com/v1/genai/";
// flux.1-dev : meilleure qualité ; flux.1-schnell : 4 étapes, quelques secondes.
const MODELES_IMAGE = ["black-forest-labs/flux.1-dev", "black-forest-labs/flux.1-schnell", "stabilityai/stable-diffusion-xl"];

function corpsImage(modele: string, prompt: string, [largeur, hauteur]: [number, number]) {
  if (modele.includes("flux.1-schnell")) return { prompt, width: largeur, height: hauteur, steps: 4, seed: 0 };
  if (modele.includes("flux")) return { prompt, mode: "base", width: largeur, height: hauteur, cfg_scale: 3.5, steps: 28, seed: 0 };
  // Stable Diffusion XL (format d'appel différent, image carrée).
  return {
    text_prompts: [
      { text: prompt, weight: 1 },
      { text: "text, letters, watermark, logo, blurry", weight: -1 },
    ],
    cfg_scale: 5,
    sampler: "K_DPM_2_ANCESTRAL",
    seed: 0,
    steps: 30,
  };
}

// Génère une image (JPEG en base64) avec la clé NVIDIA, en basculant de
// modèle si l'un est indisponible.
// Image Gemini (même clé que le texte) : secours quand NVIDIA ne répond pas.
const MODELES_IMAGE_GEMINI = ["gemini-2.5-flash-image", "gemini-2.0-flash-preview-image-generation"];

function ratioImage([largeur, hauteur]: [number, number]) {
  const r = largeur / hauteur;
  return r > 1.5 ? "16:9" : r > 1.1 ? "4:3" : r < 0.7 ? "9:16" : r < 0.9 ? "3:4" : "1:1";
}

async function imageGemini(prompt: string, format: [number, number], erreurs: string[]) {
  for (const cle of clesGemini()) {
    for (const modele of MODELES_IMAGE_GEMINI) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modele}:generateContent`, {
          method: "POST",
          signal: AbortSignal.timeout(60_000),
          headers: { "x-goog-api-key": cle, "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: modele.includes("preview")
              ? { responseModalities: ["TEXT", "IMAGE"] }
              : { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: ratioImage(format) } },
          }),
        });
        console.info("Gemini image", modele, r.status);
        if (!r.ok) {
          erreurs.push(`${modele} ${r.status}`);
          continue;
        }
        const json = (await r.json()) as { candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[] };
        const part = json.candidates?.[0]?.content?.parts?.find((x) => x.inlineData?.data);
        if (part?.inlineData?.data) return { mime: part.inlineData.mimeType ?? "image/png", base64: part.inlineData.data, moteur: "Gemini" };
        erreurs.push(`${modele} : pas d'image`);
      } catch {
        erreurs.push(`${modele} trop lent`);
      }
    }
  }
  return null;
}

// Cloudflare Workers AI (FLUX schnell, environ 150 à 200 images gratuites par
// jour) : secours après NVIDIA, avant Gemini (accord de Younes du 05/12/2026).
async function imageCloudflare(prompt: string, erreurs: string[]) {
  const compte = process.env.CLOUDFLARE_ACCOUNT_ID;
  const jeton = process.env.CLOUDFLARE_API_TOKEN;
  if (!compte || !jeton) return null;
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${compte}/ai/run/@cf/black-forest-labs/flux-1-schnell`, {
      method: "POST",
      signal: AbortSignal.timeout(45_000),
      headers: { Authorization: `Bearer ${jeton}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: prompt.slice(0, 2000), steps: 4 }),
    });
    console.info("Cloudflare image", r.status);
    if (!r.ok) {
      // Message de Cloudflare dans le journal (jeton, compte ou quota en cause).
      const detail = ((await r.json().catch(() => ({}))) as { errors?: { code?: number; message?: string }[] }).errors?.[0];
      erreurs.push(`cloudflare ${r.status}${detail ? ` ${detail.code ?? ""} ${(detail.message ?? "").slice(0, 60)}` : ""}`);
      return null;
    }
    const json = (await r.json()) as { result?: { image?: string } };
    if (json.result?.image) return { mime: "image/jpeg", base64: json.result.image, moteur: "Cloudflare FLUX" };
    erreurs.push("cloudflare : pas d'image");
  } catch {
    erreurs.push("cloudflare trop lent");
  }
  return null;
}

export async function genererImage(prompt: string, plateforme: string | null) {
  const cle = cleNvidia();
  const format = formatImage(plateforme);
  const erreurs: string[] = [];
  for (const modele of cle ? [process.env.NVIDIA_MODELE_IMAGE, ...MODELES_IMAGE].filter((m): m is string => Boolean(m)) : []) {
    let r: Response;
    try {
      r = await fetch(IMAGE_URL + modele, {
        method: "POST",
        signal: AbortSignal.timeout(modele.includes("schnell") ? 45_000 : 60_000),
        headers: { Authorization: `Bearer ${cle}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(corpsImage(modele, prompt, format)),
      });
    } catch {
      erreurs.push(`${modele.split("/")[1]} trop lent`);
      continue;
    }
    console.info("NVIDIA image", modele, r.status);
    if (!r.ok) {
      erreurs.push(`${modele.split("/")[1]} ${r.status}`);
      console.warn("NVIDIA image", modele, r.status, (await r.text()).slice(0, 200));
      continue;
    }
    const json = (await r.json()) as {
      artifacts?: { base64?: string; finishReason?: string }[];
      image?: string;
      finish_reason?: string;
    };
    const base64 = json.artifacts?.[0]?.base64 ?? json.image;
    const refus = json.artifacts?.[0]?.finishReason === "CONTENT_FILTERED" || json.finish_reason === "CONTENT_FILTERED";
    if (base64 && !refus) return { mime: "image/jpeg", base64, moteur: "NVIDIA FLUX" };
    erreurs.push(`${modele.split("/")[1]} : image refusée par le filtre`);
  }
  if (!cle) erreurs.push("clé NVIDIA absente");
  const cloudflare = await imageCloudflare(prompt, erreurs);
  if (cloudflare) return cloudflare;
  const gemini = await imageGemini(prompt, format, erreurs);
  if (gemini) return gemini;
  throw new Error(`Création d'image impossible (${erreurs.join(", ")}).`);
}
