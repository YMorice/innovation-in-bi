// Test de bout en bout de l'app Electron : npm run e2e (depuis desktop/).
//
// Vise le projet Supabase du .env racine (le projet synthétique) avec le compte de test
// TEST_EMAIL / TEST_PASSWORD, jamais affichés. Parcours des pages :
//   1. connexion, lecture des cycles, l'app s'ouvre sur « En direct » (pas de page de présentation) ;
//   2. page « L'analyse » : nuage des trous laissés passer, causes, liste des suspects ;
//   3. page « En direct » : un trou suspect percé, ce que le modèle a vu (couche en cause),
//      verdict « non conforme » ;
//   4. page « L'historique » : le trou vérifié en tête, un verdict donné depuis la liste,
//      la boucle d'amélioration continue ;
//   5. un trou de la liste rejoué d'un clic (retour à « En direct ») ;
//   6. chaque page tient dans la fenêtre sans défilement, à 1440 × 920 et à 1024 × 700 ;
//   7. aucune erreur de page ni violation de la politique de sécurité (CSP).
// Il laisse en base deux verdicts du compte de test (à retirer au besoin par SQL :
// delete from verdict_trou where operateur_email = '<compte de test>').
// Captures d'écran : dossier temporaire du système, sous arion-e2e/.

import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const DESK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RACINE = path.resolve(DESK, "..");
const require = createRequire(path.join(DESK, "package.json"));
const { _electron } = require("playwright");
process.loadEnvFile(path.join(RACINE, ".env"));
assert.ok(process.env.TEST_EMAIL && process.env.TEST_PASSWORD, "TEST_EMAIL et TEST_PASSWORD manquent dans le .env");

const SORTIE = path.join(tmpdir(), "arion-e2e");
mkdirSync(SORTIE, { recursive: true });
const capture = (win, nom) => win.screenshot({ path: path.join(SORTIE, nom + ".png") });
const texte = (win, sel) => win.textContent(sel).then((t) => t.replace(/\s+/g, " ").trim());
const etape = (titre) => console.log("• " + titre);
const PAGES = ["direct", "historique", "analyse"];

const appli = await _electron.launch({ args: ["main.js", "--env", "../.env"], cwd: DESK, timeout: 60000 });
const erreurs = [];
try {
  const win = await appli.firstWindow();
  win.on("console", (m) => {
    if (m.type() === "error" || /Content Security Policy|Refused to/.test(m.text())) erreurs.push(m.text().slice(0, 300));
  });
  win.on("pageerror", (e) => erreurs.push("pageerror : " + e.message.slice(0, 300)));
  await win.waitForLoadState("domcontentloaded");
  const taille = (l, h) => appli.evaluate(({ BrowserWindow }, [l, h]) => BrowserWindow.getAllWindows()[0].setContentSize(l, h), [l, h]);
  const aller = async (nom) => { await win.click(".ar-tab[data-aller=" + nom + "]"); await win.waitForTimeout(400); };
  // une page tient dans la fenêtre : ni elle ni le document ne défilent, et ses tableaux
  // ne défilent qu'en hauteur (pas de colonne coupée à droite)
  const tient = async (nom) => {
    const d = await win.evaluate((n) => {
      const p = $("#page-" + n), doc = document.scrollingElement;
      const tableaux = Math.max(0, ...[...p.querySelectorAll(".ar-tablewrap")].map((w) => w.scrollWidth - w.clientWidth));
      return { page: p.scrollHeight - p.clientHeight, largeur: p.scrollWidth - p.clientWidth, doc: doc.scrollHeight - doc.clientHeight, tableaux };
    }, nom);
    assert.ok(d.page <= 1 && d.largeur <= 1 && d.doc <= 1 && d.tableaux <= 1, "la page « " + nom + " » déborde : " + JSON.stringify(d));
  };
  await taille(1440, 920);

  etape("connexion, ouverture sur « En direct »");
  const securite = await win.evaluate(() => ({ secure: isSecureContext, require: typeof window.require, modele: typeof window.Modele }));
  assert.deepEqual(securite, { secure: true, require: "undefined", modele: "object" });
  if (await win.evaluate(() => document.body.classList.contains("locked"))) {
    await win.fill("#auth-form input[name=email]", process.env.TEST_EMAIL);
    await win.fill("#auth-form input[name=password]", process.env.TEST_PASSWORD);
    await win.click("#auth-submit");
  }
  await win.waitForFunction(() => !document.body.classList.contains("locked"), null, { timeout: 30000 });
  await win.waitForFunction(() => D.cycles.length > 0 && D.juge.size === D.cycles.length && !$("#btn-suspect").disabled, null, { timeout: 90000 });
  assert.equal(await win.evaluate(() => pageCourante), "direct", "l'app s'ouvre sur « En direct »");
  assert.equal(await win.evaluate(() => document.querySelectorAll("#page-probleme, .ar-tab[data-aller=probleme]").length), 0, "plus de page « Le problème »");
  assert.equal(await win.evaluate(() => document.querySelectorAll("#page-forets, .ar-tab[data-aller=forets]").length), 0, "plus de page « Les forets »");
  assert.equal(await win.evaluate(() => $("#alerte-donnees").textContent.trim()), "", "message d'erreur affiché");
  await tient("direct");
  await capture(win, "1-direct");
  // « Percer un trou au hasard » ne tire que des trous jugés (jamais « Trou non jugé »)
  const nonJuges = await win.evaluate(() => {
    const vrai = rejouer, tires = [];
    rejouer = (row) => tires.push(D.juge.get(row.key));
    try { for (let k = 0; k < 300; k++) auHasard(false); } finally { rejouer = vrai; }
    return tires.filter((j) => j.it.interrompu.oui || !Number.isFinite(j.d.p)).length;
  });
  assert.equal(nonJuges, 0, "« Percer un trou au hasard » a tiré un trou non jugé");

  etape("page « L'analyse »");
  await aller("analyse");
  const analyse = await win.evaluate(() => ({
    points: $("#nuage").data.reduce((n, t) => n + t.x.length, 0),
    // les trous suspects : tous les points rouges sauf l'usure (alerte sur le foret, pas sur le trou)
    suspects: $("#nuage").data.slice(1).filter((t) => !/^Drill wear/.test(t.name)).reduce((n, t) => n + t.x.length, 0),
    lignes: document.querySelectorAll("#liste tbody tr[data-key]").length,
    causes: $("#causes").data[0].y.length,
    hauteurNuage: $("#nuage").clientHeight,
  }));
  assert.ok(analyse.points > 0, "nuage vide");
  assert.ok(analyse.suspects > 0, "aucun trou suspect sur les données synthétiques");
  assert.equal(analyse.lignes, analyse.suspects, "la liste reprend les trous suspects du nuage");
  assert.ok(analyse.causes > 0);
  assert.ok(analyse.hauteurNuage > 150, "nuage écrasé : " + analyse.hauteurNuage + " px");
  await tient("analyse");
  await capture(win, "2-analyse");

  etape("page « En direct » : un trou suspect, verdict de la qualité");
  await aller("direct");
  await win.click("#btn-suspect");
  await win.waitForSelector("#carte button[data-verdict]", { timeout: 90000 });
  assert.match(await texte(win, "#carte"), /Check this hole|Have this drill bit checked/);
  assert.ok(await win.evaluate(() => $("#courbes").data[2].x.length > 0), "courbe du trou vide");
  // ce que le modèle a vu : une ligne par couche, au moins une en cause
  const vu = await win.evaluate(() => ({
    titre: $("#carte .vu")?.textContent || "", lignes: document.querySelectorAll("#carte .vu li").length,
    ecarts: document.querySelectorAll("#carte .vu li.ecart").length,
    // la liste sous son titre, pas à côté
    aligne: Math.abs($("#carte .vu ul").getBoundingClientRect().left - $("#carte .vu p").getBoundingClientRect().left) < 2,
  }));
  assert.ok(vu.aligne, "bloc « Ce que le modèle a vu » en colonnes");
  assert.match(vu.titre, /What the model saw/);
  assert.ok(vu.lignes >= 2, "bloc « Ce que le modèle a vu » vide");
  assert.ok(vu.ecarts >= 1, "aucune ligne en cause pour un trou alerté");
  await tient("direct");
  await capture(win, "3-decision");
  await win.click("#carte button[data-verdict=non_conforme]");
  await win.waitForFunction(() => /saved in the database|noted on this workstation/.test($("#carte").textContent), null, { timeout: 20000 });
  const juge = await win.evaluate(() => ({ key: D.courant.row.key, motif: D.courant.d.motif }));
  assert.match(await texte(win, "#carte"), /saved in the database/, "le verdict (motif " + juge.motif + ") part en base (migrations verdict_trou et verdict_motifs appliquées ?)");

  etape("page « L'historique » : le trou vérifié, un verdict depuis la liste, la boucle");
  await win.click("#vers-historique");
  await win.waitForTimeout(400);
  assert.equal(await win.evaluate(() => pageCourante), "historique");
  const tete = await win.evaluate(() => ({ filtre: D.filtre, cle: $("#historique tbody tr[data-key]")?.dataset.key, frais: $("#historique tbody tr[data-key]")?.className }));
  assert.deepEqual(tete, { filtre: "verifies", cle: juge.key, frais: "frais" }, "le trou vérifié arrive en tête des vérifiés");
  assert.match(await texte(win, "#boucle"), /Alert reliability/);
  assert.match(await texte(win, "#boucle"), /The model learns/);
  await win.click("#filtres [data-filtre=a_verifier]");
  const avant = await win.evaluate(() => {
    const tr = document.querySelector("#historique tbody tr[data-key]");
    return { cle: tr && tr.dataset.key, n: document.querySelectorAll("#historique tbody tr[data-key]").length };
  });
  assert.ok(avant.cle, "aucune alerte à vérifier");
  await win.click('#historique tr[data-key="' + avant.cle + '"] button[data-juger=conforme]');
  await win.waitForFunction((k) => D.verdicts.has(k), avant.cle, { timeout: 20000 });
  const apres = await win.evaluate((k) => ({ v: D.verdicts.get(k), n: document.querySelectorAll("#historique tbody tr[data-key]").length }), avant.cle);
  assert.equal(apres.v.verdict, "conforme");
  assert.ok(apres.v.enBase, "le verdict donné depuis la liste part en base");
  assert.equal(apres.n, avant.n - 1, "le trou vérifié quitte la liste « À vérifier »");
  await tient("historique");
  await capture(win, "4-historique");
  await win.keyboard.press("ArrowLeft");
  assert.equal(await win.evaluate(() => pageCourante), "direct", "la flèche ← revient à la page précédente");

  etape("un trou de la liste rejoué d'un clic");
  await aller("analyse");
  const cle = await win.evaluate(() => document.querySelector("#liste tbody tr[data-key]:last-child").dataset.key);
  await win.click("#liste tbody tr[data-key]:last-child");
  await win.waitForFunction((k) => pageCourante === "direct" && D.courant && D.courant.row.key === k && D.courant.phase !== "percage", cle, { timeout: 90000 });
  assert.notEqual(await win.evaluate(() => D.courant.phase), "erreur");
  await capture(win, "5-rejeu");

  etape("chaque page tient dans la plus petite fenêtre (1024 × 700)");
  await taille(1024, 700);
  for (const nom of PAGES) {
    await aller(nom);
    await tient(nom);
    await capture(win, "6-petit-" + nom);
  }

  assert.deepEqual(erreurs, [], "erreurs de page ou violations de CSP");
  console.log("✓ parcours complet · captures dans " + SORTIE);
} finally {
  await appli.close();
}
