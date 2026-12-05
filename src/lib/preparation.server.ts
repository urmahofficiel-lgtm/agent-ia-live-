import { nomPlateforme } from "./plateformes";
import { estEtranger, marcheDe } from "./marches";
import { demanderIA, formatImage, genererImage, promptImage, rediger, type Consigne } from "./ia.server";
import { consigneChoixPhoto, lireChoixPhoto, photosDisponibles, type PhotoStockee } from "./phototheque";
import { composerVisuel, textesVisuel } from "./visuel.server";
import { photo as photoDeBanque } from "./pexels.server";
import { lireMotsCles, motsClesDeSecours, orientationDuFormat } from "./recherche-photo";
import { ligneContexte } from "./visuel";
import { couleurDuSite } from "./site.server";
import { ACCENT_DEFAUT } from "./couleurs";
import { nomStyleImage, type StyleImage } from "./styles";

export const URL_SITE = "https://agent-ia-live.vercel.app";
export const urlVisuel = (id: string) => `${URL_SITE}/api/visuels/${id}`;

// Ce qu'il faut pour enregistrer l'avancement : fourni par le site (jeton de
// l'utilisateur) ou par le moteur (fonctions protégées par le secret).
export type Ecrivain = {
  journal: (niveau: "info" | "action" | "erreur", message: string, image?: string) => PromiseLike<unknown>;
  enregistrer: (resultat: Record<string, unknown>) => PromiseLike<unknown>;
  ajouterVisuel: (mime: string, base64: string, prompt: string) => Promise<string>;
  // Photothèque (images préparées, Canva…) : facultative.
  phototheque?: () => Promise<PhotoStockee[]>;
  photoUtilisee?: (id: string) => PromiseLike<unknown>;
};

// Une image de la photothèque qui va avec le post, ou null.
async function photoDeLaPhototheque(e: Ecrivain, post: string) {
  if (!e.phototheque) return null;
  const photos = photosDisponibles(await e.phototheque().catch(() => []));
  if (!photos.length) return null;
  const choix = lireChoixPhoto(
    await demanderIA(consigneChoixPhoto(post, photos), { systeme: "Tu es directeur artistique. Tu réponds uniquement en JSON valide.", maxTokens: 200 }).catch(() => ""),
    photos,
  );
  if (!choix) return null;
  const r = await fetch(choix.url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!r?.ok) return null;
  const mime = r.headers.get("content-type") ?? "image/jpeg";
  if (!mime.startsWith("image/")) return null;
  await Promise.resolve(e.photoUtilisee?.(choix.id)).catch(() => null);
  return { mime, base64: Buffer.from(await r.arrayBuffer()).toString("base64"), description: choix.description };
}

// `style_visuel` : photo (par défaut), accroche, citation ou promo.
export type TacheAPreparer = Consigne & { brouillon?: string | null; visuel_url?: string | null; style_visuel?: StyleImage };

// Prépare une tâche étape par étape, en racontant chaque étape dans le
// journal « en direct » : rédaction, puis (pour une publication) visuel.
export async function preparer(t: TacheAPreparer, contexte: string | null, e: Ecrivain) {
  let brouillon = t.brouillon ?? null;
  // Marché étranger : son drapeau dans le journal (« pour Facebook 🇮🇹 »).
  const ou = t.plateforme ? ` pour ${nomPlateforme(t.plateforme)}${estEtranger(t.marche) ? ` ${marcheDe(t.marche).drapeau}` : ""}` : "";

  if (!brouillon) {
    await e.journal("action", `✍️ Rédaction${ou} : « ${t.titre} »${contexte ? " — selon votre stratégie" : ""}`);
    brouillon = await rediger(t, contexte);
    await e.enregistrer({ brouillon, genere_le: new Date().toISOString() });
    await e.journal("info", `Texte prêt : « ${brouillon.slice(0, 140)}${brouillon.length > 140 ? "…" : ""} »`);
  }

  let visuel_url = t.visuel_url ?? null;
  if (t.type === "publication" && !visuel_url) {
    try {
      const style = t.style_visuel ?? "photo";
      await e.journal("action", style === "photo" ? "🎨 Conception du visuel adapté au post…" : `🎨 Conception du visuel « ${nomStyleImage(style)} »…`);
      // Styles avec texte : textes et couleur de la marque préparés pendant
      // que l'image se crée (ces promesses ne lèvent jamais d'erreur).
      const site = ligneContexte(contexte, "Site / lien").split(/\s/)[0];
      const mettreEnPage = (s: Exclude<StyleImage, "photo">) =>
        Promise.all([
          textesVisuel(s, { titre: t.titre, brouillon }, contexte, t.marche),
          site ? couleurDuSite(site).catch(() => null) : Promise.resolve(null),
        ]);
      // Rendu final : le style demandé, ou le visuel aux couleurs de la marque
      // quand l'image IA n'a pas pu être créée.
      let rendu: Exclude<StyleImage, "photo"> | null = style === "photo" ? null : style;
      let miseEnPage = rendu ? mettreEnPage(rendu) : null;
      let prompt = "";
      let image: { mime: string; base64: string } | null = null;
      // Citation : fond sobre aux couleurs de la marque, pas de photo.
      // Photothèque d'abord : une image préparée qui va avec le post.
      const stockee = style !== "citation" ? await photoDeLaPhototheque(e, brouillon) : null;
      if (stockee) {
        image = { mime: stockee.mime, base64: stockee.base64 };
        prompt = `Photothèque : ${stockee.description}`;
        await e.journal("info", `Image de la photothèque : ${stockee.description.slice(0, 120)}`);
      } else if (style !== "citation") {
        prompt = await promptImage(brouillon, t.plateforme, contexte, t.marche);
        // Place laissée au texte incrusté.
        if (style !== "photo") prompt += " Keep the lower third simple and uncluttered.";
        await e.journal("info", `Idée de visuel : ${prompt.slice(0, 160)}`);
        // Vraie photo de banque d'abord (Pexels puis Pixabay) : meilleure
        // qualité que l'image IA (demande de Younes du 05/12/2026). L'IA ne
        // sert qu'en secours.
        const reel = await vraiePhoto(prompt, t.plateforme);
        if (reel) {
          image = { mime: "image/jpeg", base64: reel.donnees.toString("base64") };
          prompt = `Photo de banque d'images (${reel.recherche}) : ${prompt}`;
          await e.journal("info", `📷 Vraie photo trouvée (« ${reel.recherche} »).`);
        }
      }
      if (!image && style !== "citation" && !stockee) {
        await e.journal("action", "🖼️ Génération de l'image par IA…");
        try {
          const cree = await genererImage(prompt, t.plateforme);
          image = { mime: cree.mime, base64: cree.base64 };
          await e.journal("info", `Image créée (${cree.moteur}).`);
        } catch (err) {
          // Ni vraie photo adaptée ni image IA : fond aux couleurs de la marque
          // et titre du post.
          await e.journal("erreur", `Image IA indisponible (${err instanceof Error ? err.message.slice(0, 160) : "erreur"}) : visuel aux couleurs de la marque à la place.`);
          if (!rendu) {
            rendu = "citation";
            miseEnPage = mettreEnPage(rendu);
          }
        }
      }
      if (miseEnPage && rendu) {
        const [textes, couleur] = await miseEnPage;
        await e.journal("action", `🔤 Mise en page du texte : « ${textes.titre.slice(0, 80)} »`);
        try {
          const jpeg = await composerVisuel(
            rendu,
            image ? Buffer.from(image.base64, "base64") : null,
            textes,
            formatImage(t.plateforme),
            couleur ?? ACCENT_DEFAUT,
            ligneContexte(contexte, "Marque"),
          );
          if (rendu === "citation") prompt = `Visuel de marque : ${textes.titre}`;
          image = { mime: "image/jpeg", base64: jpeg.toString("base64") };
        } catch (err) {
          // Mise en page impossible : la photo seule reste utilisable.
          if (!image) throw err;
          await e.journal("erreur", `Texte non incrusté (${err instanceof Error ? err.message.slice(0, 120) : "erreur"}) : photo seule.`);
        }
      }
      if (!image) throw new Error("Aucune image créée.");
      const id = await e.ajouterVisuel(image.mime, image.base64, prompt);
      visuel_url = urlVisuel(id);
      await e.enregistrer({ visuel_id: id, visuel_url, visuel_prompt: prompt, visuel_style: rendu ?? style });
      await e.journal("info", "Image prête.", visuel_url);
    } catch (err) {
      // Pas d'image : la publication reste possible en texte seul. On note
      // l'échec pour que le moteur ne réessaie pas en boucle.
      await e.enregistrer({ visuel_echec: true });
      await e.journal("erreur", `Visuel non créé : ${err instanceof Error ? err.message : "erreur"}`);
    }
  }

  return { brouillon, visuel_url };
}


// Vraie photo de banque d'images pour un visuel : mots-clés choisis par l'IA à
// partir de la description, puis recherche Pexels (Pixabay en secours).
async function vraiePhoto(description: string, plateforme: string | null): Promise<{ donnees: Buffer; recherche: string } | null> {
  let recherche = motsClesDeSecours(description);
  try {
    const r = await demanderIA(
      `Donne 3 à 4 mots-clés EN ANGLAIS pour trouver sur une banque d'images (Pexels) une vraie photo de qualité qui illustre ce visuel. Des noms concrets (métier, objet, lieu), pas d'adjectif. Réponds sur une seule ligne : STOCK: mot, mot, mot\n\nVisuel : ${description.slice(0, 600)}`,
      { systeme: "Tu choisis des mots-clés de recherche d'images.", maxTokens: 60, delaiTotal: 20_000 },
    );
    recherche = lireMotsCles(r) ?? recherche;
  } catch {
    // mots-clés de secours
  }
  const donnees = await photoDeBanque(recherche, orientationDuFormat(formatImage(plateforme))).catch(() => null);
  return donnees && donnees.length > 40_000 ? { donnees, recherche } : null;
}
