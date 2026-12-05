import { choisirVideo, langueRecherche, lienPhoto, type PhotoPexels, type VideoPexels } from "./pexels";
import { classerPhotos } from "./recherche-photo";
import { choisirPhotoPixabay, choisirVideoPixabay, type PhotoPixabay, type VideoPixabay } from "./pixabay";

const BASE = "https://api.pexels.com";
const TAILLE_MAX = 30_000_000;

// Pexels d'abord, Pixabay en secours (clé PIXABAY_API_KEY, accord de Younes du 05/12/2026).
export const pexelsConfigure = () => Boolean(process.env.PEXELS_API_KEY || process.env.PIXABAY_API_KEY);

async function pixabay<T>(chemin: "" | "videos/", params: Record<string, string>): Promise<T[]> {
  const cle = process.env.PIXABAY_API_KEY;
  if (!cle) return [];
  const q = new URLSearchParams({ key: cle, safesearch: "true", per_page: "20", ...params });
  const r = await fetch(`https://pixabay.com/api/${chemin}?${q}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!r?.ok) {
    console.warn("Pixabay", chemin, r?.status);
    return [];
  }
  return (((await r.json()) as { hits?: T[] }).hits ?? []);
}

async function appel<T>(chemin: string): Promise<T | null> {
  const cle = process.env.PEXELS_API_KEY;
  if (!cle) return null;
  const r = await fetch(BASE + chemin, { headers: { Authorization: cle }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) {
    console.warn("Pexels", chemin, r.status);
    return null;
  }
  return (await r.json()) as T;
}

async function telecharger(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(45_000) });
  if (!r.ok) return null;
  const taille = Number(r.headers.get("content-length") ?? 0);
  if (taille > TAILLE_MAX) return null;
  const b = Buffer.from(await r.arrayBuffer());
  return b.length > TAILLE_MAX ? null : b;
}

// Séquence vidéo verticale réelle pour une scène (ou null si rien d'adapté).
// `dejaVus` : identifiants déjà utilisés dans la vidéo (mis à jour ici), pour
// ne jamais montrer deux fois la même séquence.
export async function sequenceVerticale(recherche: string, duree: number, dejaVus: Set<number> = new Set()): Promise<Buffer | null> {
  if (!recherche) return null;
  const q = new URLSearchParams({ query: recherche, orientation: "portrait", size: "medium", per_page: "15", locale: langueRecherche(recherche) });
  const r = await appel<{ videos: VideoPexels[] }>(`/videos/search?${q}`);
  const choix = r ? choisirVideo(r.videos ?? [], duree, dejaVus) : null;
  if (choix) {
    dejaVus.add(choix.id);
    return telecharger(choix.fichier.link);
  }
  // Secours Pixabay (vidéos horizontales le plus souvent : le montage recadre).
  const p = choisirVideoPixabay(await pixabay<VideoPixabay>("videos/", { q: recherche.slice(0, 100) }), duree, dejaVus);
  if (!p) return null;
  dejaVus.add(p.id);
  return telecharger(p.url);
}

// Photo réelle (secours quand la génération d'image IA échoue).
export async function photo(
  recherche: string,
  orientation: "portrait" | "paysage" | "carre",
  dejaVus: Set<number> = new Set(),
): Promise<Buffer | null> {
  if (!recherche) return null;
  const q = new URLSearchParams({
    query: recherche,
    orientation: orientation === "paysage" ? "landscape" : orientation === "carre" ? "square" : "portrait",
    per_page: "10",
    locale: langueRecherche(recherche),
  });
  const r = await appel<{ photos: PhotoPexels[] }>(`/v1/search?${q}`);
  const p = classerPhotos(r?.photos ?? [], (x) => x.alt, recherche).find((x) => !dejaVus.has(x.id));
  if (p) {
    dejaVus.add(p.id);
    return telecharger(lienPhoto(p, orientation));
  }
  // Secours Pixabay.
  const hits = await pixabay<PhotoPixabay>("", {
    q: recherche.slice(0, 100),
    image_type: "photo",
    orientation: orientation === "paysage" ? "horizontal" : orientation === "portrait" ? "vertical" : "all",
    lang: langueRecherche(recherche).slice(0, 2),
  });
  const px = choisirPhotoPixabay(classerPhotos(hits, (x) => x.tags, recherche), dejaVus);
  if (!px) return null;
  dejaVus.add(px.id);
  return telecharger(px.url);
}
