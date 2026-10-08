// Test de bout en bout de l'app Electron : npm run e2e (depuis desktop/).
//
// Vise le projet Supabase du .env racine (le projet synthétique) avec le compte de test
// TEST_EMAIL / TEST_PASSWORD, jamais affichés. Parcours :
//   1. connexion, lecture des cycles ;
//   2. rejeu d'un trou signalé, verdict « non conforme » au clavier, enregistré en base ;
//   3. perceuse branchée sur un dossier temporaire, un export y est écrit, le poste le juge ;
//   4. onglet Modèle : entraînement de la régression logistique sur la vérité terrain jointe ;
//   5. aucune erreur de page ni violation de la politique de sécurité (CSP).
// Il laisse en base un ou deux verdicts du compte de test (à retirer au besoin par SQL :
// delete from verdict_trou where operateur_email = '<compte de test>').
// Captures d'écran : dossier temporaire du système, sous arion-e2e/.

import { createRequire } from "node:module";
import { readFileSync, existsSync, mkdirSync, copyFileSync, renameSync, readdirSync } from "node:fs";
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
const PERCEUSE = path.join(SORTIE, "perceuse-" + Date.now());
mkdirSync(PERCEUSE, { recursive: true });
const capture = (win, nom, plein = false) => win.screenshot({ path: path.join(SORTIE, nom + ".png"), fullPage: plein });
const carte = (win) => win.textContent("#po-carte").then((t) => t.replace(/\s+/g, " ").trim());
const etape = (titre) => console.log("• " + titre);

const appli = await _electron.launch({ args: ["main.js", "--env", "../.env"], cwd: DESK, timeout: 60000 });
const erreurs = [];
try {
  const win = await appli.firstWindow();
  win.on("console", (m) => {
    if (m.type() === "error" || /Content Security Policy|Refused to/.test(m.text())) erreurs.push(m.text().slice(0, 300));
  });
  win.on("pageerror", (e) => erreurs.push("pageerror : " + e.message.slice(0, 300)));
  await win.waitForLoadState("domcontentloaded");

  etape("connexion");
  const securite = await win.evaluate(() => ({ secure: isSecureContext, require: typeof window.require, poste: typeof window.poste }));
  assert.deepEqual(securite, { secure: true, require: "undefined", poste: "object" });
  if (await win.evaluate(() => document.body.classList.contains("locked"))) {
    await win.fill("#auth-form input[name=email]", process.env.TEST_EMAIL);
    await win.fill("#auth-form input[name=password]", process.env.TEST_PASSWORD);
    await win.click("#auth-submit");
  }
  await win.waitForFunction(() => !document.body.classList.contains("locked"), null, { timeout: 30000 });
  await win.waitForFunction(() => S.cycles.size > 0 && S.recettes && S.recettes.size > 0, null, { timeout: 60000 });
  assert.equal(await win.evaluate(() => S.tab), "poste", "l'app s'ouvre sur le poste de perçage");

  etape("rejeu d'un trou signalé");
  await win.selectOption("#po-vitesse", "25");
  await win.selectOption("#po-mode", "alerte");
  await win.click("#po-rejouer");
  await win.waitForSelector("#po-carte button[data-verdict]", { timeout: 90000 });
  await capture(win, "1-decision");
  const avant = await carte(win);
  assert.match(avant, /Vérifiez ce trou|Premier article|Cycle interrompu/);
  await win.keyboard.press("2");
  await win.waitForFunction(() => /enregistré en base|gardé sur ce poste/.test(document.querySelector("#po-carte").textContent), null, { timeout: 20000 });
  assert.match(await carte(win), /enregistré en base/, "le verdict part en base (migration verdict_trou appliquée ?)");
  await capture(win, "2-verdict");

  etape("perceuse branchée sur un dossier");
  await appli.evaluate(({ dialog }, dossier) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dossier] }); }, PERCEUSE);
  await win.click("#po-brancher");
  await win.waitForFunction(() => /Perceuse branchée/.test(document.querySelector("#po-perceuse").textContent), null, { timeout: 10000 });
  const synth = path.join(RACINE, "donnees", "synthetiques");
  const source = existsSync(synth) ? path.join(synth, readdirSync(synth).filter((f) => f.endsWith(".xls")).sort()[40]) : path.join(RACINE, "donnees", "fichier_ano.xls");
  const essai = path.join(PERCEUSE, "DT00099 - essai automatique Ø8");
  mkdirSync(essai);
  copyFileSync(source, path.join(essai, "cycle.xls.part"));
  renameSync(path.join(essai, "cycle.xls.part"), path.join(essai, "cycle.xls"));
  await win.waitForFunction(() => {
    const t = document.querySelector("#po-carte").textContent;
    return /perceuse/.test(t) && !/Perçage en cours/.test(t);
  }, null, { timeout: 60000 });
  await capture(win, "3-perceuse");
  const lu = await carte(win);
  assert.match(lu, /perceuse · .*DT00099/, "le trou vient du dossier de la perceuse");
  if (await win.$("#po-carte button[data-verdict]")) await win.keyboard.press("1");

  etape("onglet Modèle");
  const csv = path.join(synth, "verite_terrain.csv");
  if (existsSync(csv)) await win.evaluate((t) => { ingestCSV("verite_terrain.csv", t); refresh(); }, readFileSync(csv, "utf8"));
  await win.evaluate(() => setTab("modele"));
  await win.waitForSelector("#mo-go");
  await win.selectOption("#mo-type", "logistique");
  if (existsSync(csv)) await win.selectOption("#mo-source", "verite");
  await win.click("#mo-go");
  await win.waitForFunction(() => /AUC|Pas assez/.test(document.querySelector("#tab-modele").textContent), null, { timeout: 60000 });
  await win.waitForTimeout(1000);
  await capture(win, "4-modele", true);
  if (existsSync(csv)) assert.match(await win.textContent("#mo-kpis"), /AUC hors pli/);

  assert.deepEqual(erreurs, [], "erreurs de page ou violations de CSP");
  console.log("✓ parcours complet · captures dans " + SORTIE);
} finally {
  await appli.close();
}
