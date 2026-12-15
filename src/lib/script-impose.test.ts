import { describe, expect, it } from "vitest";
import { consigneAvecScript, morceaux, plansImposes, scriptImpose, sujetSansScript } from "./script-impose";

const SCRIPT = `Construire un bâtiment : huit étapes, huit pièges, et la bonne solution.

Étape un, le sol. Sans étude, il tasse et les murs fissurent. Solution : une étude de sol, puis des fondations adaptées.

La peinture. Jamais sur un support humide : on mesure, on laisse sécher, puis une sous-couche.`;

describe("script de voix off imposé", () => {
  it("se range dans la consigne et se relit à l'identique", () => {
    const c = consigneAvecScript("Vidéo sur les 8 étapes", SCRIPT);
    expect(scriptImpose(c)).toBe(SCRIPT);
    expect(sujetSansScript(c)).toBe("Vidéo sur les 8 étapes");
    expect(scriptImpose("Une consigne normale")).toBeNull();
    expect(consigneAvecScript("Sujet", "  ")).toBe("Sujet");
  });

  it("garde tous les mots, dans l'ordre", () => {
    const plans = plansImposes(SCRIPT);
    expect(plans.map((p) => p.phrase).join(" ")).toBe(SCRIPT.replace(/\s+/g, " "));
    expect(plans.every((p) => p.phrase.length <= 100)).toBe(true);
    expect(plans.every((p) => p.icones[0])).toBe(true);
  });

  it("titre de journal = début du paragraphe", () => {
    const plans = plansImposes(SCRIPT);
    expect(plans.find((p) => p.phrase.startsWith("Étape un"))?.titre).toBe("ÉTAPE UN, LE SOL");
  });

  it("coupe les phrases trop longues à la virgule", () => {
    const longue = "On pose le ferraillage, on vérifie les cales, on contrôle l'enrobage, on appelle le bureau d'études, puis on coule le béton.";
    expect(morceaux(longue).every((m) => m.length <= 100)).toBe(true);
    expect(morceaux(longue).join(" ")).toBe(longue);
  });
});
