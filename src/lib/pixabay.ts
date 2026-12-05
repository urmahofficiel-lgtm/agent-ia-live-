// Pixabay (photos et vidéos libres de droits, usage commercial permis, sans
// mention obligatoire) : second fournisseur quand Pexels n'a rien d'adapté.
// Logique pure, partagée par le serveur et les tests.

export type PhotoPixabay = { id: number; largeImageURL?: string; webformatURL?: string; imageWidth?: number; imageHeight?: number; tags?: string };
export type FichierVideoPixabay = { url?: string; width?: number; height?: number; size?: number };
export type VideoPixabay = { id: number; duration: number; videos?: Record<string, FichierVideoPixabay | undefined> };

// Identifiants négatifs : jamais confondus avec ceux de Pexels dans « déjà vus ».
export const idPixabay = (id: number) => -Math.abs(id);

export function choisirPhotoPixabay(hits: PhotoPixabay[], dejaVus: Set<number>) {
  const p = hits.find((x) => (x.largeImageURL || x.webformatURL) && !dejaVus.has(idPixabay(x.id)));
  return p ? { id: idPixabay(p.id), url: (p.largeImageURL || p.webformatURL)! } : null;
}

// Vidéo assez longue, fichier de 30 Mo au plus, la plus grande taille possible.
export function choisirVideoPixabay(hits: VideoPixabay[], duree: number, dejaVus: Set<number>, tailleMax = 30_000_000) {
  for (const v of hits) {
    if (dejaVus.has(idPixabay(v.id)) || v.duration < Math.min(duree, 4)) continue;
    const f = ["large", "medium", "small", "tiny"].map((k) => v.videos?.[k]).find((x) => x?.url && (!x.size || x.size <= tailleMax));
    if (f?.url) return { id: idPixabay(v.id), url: f.url };
  }
  return null;
}
