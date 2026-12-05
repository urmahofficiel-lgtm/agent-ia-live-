// Mots-clés de recherche pour une vraie photo de banque d'images (Pexels,
// Pixabay) à partir de la description du visuel. Logique pure, testée.

// Quelques mots anglais tirés de la consigne de l'IA (« STOCK: a, b, c »), sinon
// des noms concrets de la description du visuel.
export function lireMotsCles(reponse: string): string | null {
  const ligne = reponse.replace(/[*`"]/g, "").split("\n").map((l) => l.trim()).find((l) => /[a-z]/i.test(l));
  if (!ligne) return null;
  const mots = ligne.replace(/^(stock|keywords?|mots[- ]cl[ée]s)\s*:\s*/i, "").replace(/[^A-Za-z ,-]/g, " ").split(/[,\s]+/).filter((m) => m.length > 2).slice(0, 5);
  return mots.length >= 2 ? mots.join(" ").toLowerCase() : null;
}

const VIDES = new Set(["realistic", "authentic", "photo", "photograph", "image", "natural", "light", "daylight", "french", "with", "and", "the", "standing", "inside", "wearing", "high", "quality", "vertical", "composition", "style", "shot", "scene"]);

export function motsClesDeSecours(description: string): string {
  const mots = description.toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter((m) => m.length > 3 && !VIDES.has(m));
  return [...new Set(mots)].slice(0, 4).join(" ") || "construction worker";
}

export function orientationDuFormat([largeur, hauteur]: [number, number]): "portrait" | "paysage" | "carre" {
  const r = largeur / hauteur;
  return r < 0.9 ? "portrait" : r > 1.15 ? "paysage" : "carre";
}
