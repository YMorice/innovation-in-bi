// Fabrique Arion.app (macOS) : le poste de perçage à ouvrir d'un double-clic, branché sur le
// projet Supabase d'un fichier d'environnement, par défaut ../.env.prod (les vraies données).
//
//   npm run empaqueter                       → dist/Arion.app, vraies données (../.env.prod)
//   npm run empaqueter -- --env ../.env      → sur le projet synthétique, pour essayer
//   npm run empaqueter -- --installer        → copie aussi l'app dans /Applications
//
// Dans l'app : le code de la coque (main.js) et les trois bibliothèques servies à la page, la
// page elle-même (Resources/page : index.html, modele.js, arion/) et la config
// (Resources/config.json : URL et clé publique seulement, refus d'une clé secrète comme au
// build Netlify). L'app s'appelle « Arion » : sa session est à part de celle de `npm start`,
// qui vise la base de test.
// Signature ad hoc : l'app s'ouvre sur ce Mac ; sur un autre, macOS demandera confirmation.
//
// Lancé par Electron avec --icone, le même fichier dessine l'icône (héron Arion) en PNG.

"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ICI = __dirname;
const PAGE = path.resolve(ICI, "..", "app");
const arg = (nom, defaut) => { const i = process.argv.indexOf(nom); return i > 0 ? process.argv[i + 1] : defaut; };

// Héron simplifié d'Arion (bundle.js du design system) sur le carré de l'icône macOS.
function iconeSvg() {
  const src = fs.readFileSync(path.join(PAGE, "arion", "bundle.js"), "utf8");
  const m = src.match(/<path class="links" stroke-width="([\d.]+)" d="([^"]+)"\/><g class="nodes">(.*?)<\/g><circle class="eye" cx="(\d+)" cy="(\d+)" r="(\d+)"\/>/);
  if (!m) throw new Error("marque introuvable dans app/arion/bundle.js");
  const h = 600, s = h / 882, w = 612 * s;   // le héron fait 612 × 882
  return '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">' +
    '<rect x="100" y="100" width="824" height="824" rx="185" fill="#0a0d10"/>' +
    '<g transform="translate(' + ((1024 - w) / 2).toFixed(1) + " " + ((1024 - h) / 2).toFixed(1) + ") scale(" + s.toFixed(5) + ')">' +
    '<path fill="none" stroke="#e9edf0" stroke-opacity=".45" stroke-linecap="round" stroke-width="' + m[1] + '" d="' + m[2] + '"/>' +
    '<g fill="#e9edf0">' + m[3] + "</g>" +
    '<circle fill="#f0674a" cx="' + m[4] + '" cy="' + m[5] + '" r="' + m[6] + '"/></g></svg>';
}

if (process.versions.electron) {
  // ---------------------------------------------------------------- rendu de l'icône (Electron)
  const { app, BrowserWindow } = require("electron");
  const sortie = arg("--icone");
  app.whenReady().then(async () => {
    const w = new BrowserWindow({ show: false, width: 1024, height: 1024, useContentSize: true, transparent: true, frame: false, webPreferences: { offscreen: true } });
    w.webContents.setFrameRate(5);
    const html = '<html><body style="margin:0;background:transparent">' + iconeSvg() + "</body></html>";
    await w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    await new Promise((r) => setTimeout(r, 400));
    const img = await w.webContents.capturePage();
    fs.writeFileSync(sortie, img.resize({ width: 1024, height: 1024 }).toPNG());
    app.quit();
  });
} else {
  // ---------------------------------------------------------------- fabrication (Node)
  principal().catch((err) => { console.error("\nÉchec : " + err.message); process.exit(1); });
}

async function principal() {
  const { execFileSync } = require("node:child_process");
  const { parseEnv } = require("node:util");
  const { packager } = require("@electron/packager");
  const { resoudreConfig } = require("../app/build-config.js");
  const pkg = require("./package.json");
  const electronVersion = require("electron/package.json").version;
  const lancer = (cmd, args) => execFileSync(cmd, args, { stdio: ["ignore", "pipe", "inherit"] });

  // 1. Config : URL et clé publique, vérifiées comme au build Netlify.
  const envFichier = path.resolve(process.cwd(), arg("--env", "../.env.prod"));
  if (!fs.existsSync(envFichier)) {
    throw new Error("fichier d'environnement introuvable : " + envFichier +
      "\nLe créer avec SUPABASE_URL et SUPABASE_KEY (clé publishable ou anon du projet).");
  }
  const config = resoudreConfig(parseEnv(fs.readFileSync(envFichier, "utf8")), "de " + path.basename(envFichier));
  config.notes.forEach((n) => console.log(n));
  console.log("Projet visé : " + config.url + " (" + path.basename(envFichier) + ")");

  // 2. Dossier d'étape : ce qui entre dans l'app, et rien d'autre.
  const etape = fs.mkdtempSync(path.join(os.tmpdir(), "arion-"));
  const code = path.join(etape, "code"), page = path.join(etape, "page");
  fs.mkdirSync(code); fs.mkdirSync(page);
  for (const f of ["main.js"]) fs.copyFileSync(path.join(ICI, f), path.join(code, f));
  fs.writeFileSync(path.join(code, "package.json"), JSON.stringify(
    { name: pkg.name, productName: "Arion", version: pkg.version, description: pkg.description, main: "main.js", private: true }, null, 2));
  // bibliothèques servies à la page : les chemins path.join(NM, …) de main.js
  const main = fs.readFileSync(path.join(ICI, "main.js"), "utf8");
  const libs = [...main.matchAll(/path\.join\(NM, ([^)]+)\)/g)].map((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]));
  // autant de bibliothèques que de copies "vendor/…" déclarées dans CDN (2 depuis le retrait
  // de la locale française de Plotly) : un seuil fixe cassait l'empaquetage à chaque retrait
  const attendues = new Set([...main.matchAll(/"vendor\/([^"]+)"/g)].map((m) => m[1])).size;
  if (!libs.length || libs.length !== attendues)
    throw new Error("bibliothèques de main.js introuvables (VENDOR : " + libs.length + ", CDN : " + attendues + ")");
  for (const parts of libs) {
    const dst = path.join(code, "node_modules", ...parts);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ICI, "node_modules", ...parts), dst);
  }
  for (const f of ["index.html", "modele.js"]) fs.copyFileSync(path.join(PAGE, f), path.join(page, f));
  fs.cpSync(path.join(PAGE, "arion"), path.join(page, "arion"), { recursive: true });
  const configJson = path.join(etape, "config.json");
  fs.writeFileSync(configJson, JSON.stringify({ url: config.url, key: config.key }));

  // 3. Icône : rendu par Electron, puis jeu de tailles macOS (sips, iconutil).
  let icone;
  try {
    const png = path.join(etape, "icone.png"), jeu = path.join(etape, "icone.iconset");
    lancer(require("electron"), [__filename, "--icone", png]);
    fs.mkdirSync(jeu);
    for (const t of [16, 32, 128, 256, 512]) {
      lancer("sips", ["-z", String(t), String(t), png, "--out", path.join(jeu, "icon_" + t + "x" + t + ".png")]);
      lancer("sips", ["-z", String(2 * t), String(2 * t), png, "--out", path.join(jeu, "icon_" + t + "x" + t + "@2x.png")]);
    }
    icone = path.join(etape, "Arion.icns");
    lancer("iconutil", ["-c", "icns", jeu, "-o", icone]);
  } catch (err) {
    console.warn("Icône non générée (" + err.message + ") : icône d'Electron par défaut.");
    icone = undefined;
  }

  // 4. L'app.
  const sortie = path.join(ICI, "dist");
  const [dossier] = await packager({
    dir: code, out: sortie, overwrite: true, prune: false, asar: true,
    name: "Arion", executableName: "Arion", appBundleId: "fr.arion.poste", appCategoryType: "public.app-category.productivity",
    appVersion: pkg.version, buildVersion: pkg.version, electronVersion,
    platform: "darwin", arch: process.arch, icon: icone,
    extraResource: [page, configJson],
  });
  const appli = path.join(dossier, "Arion.app");

  // 5. Signature ad hoc (obligatoire sur Apple Silicon), sans attribut de quarantaine.
  lancer("xattr", ["-cr", appli]);
  lancer("codesign", ["--force", "--deep", "--sign", "-", appli]);
  lancer("codesign", ["--verify", "--deep", "--strict", appli]);
  fs.rmSync(etape, { recursive: true, force: true });
  console.log("App prête : " + appli);

  // 6. Option --installer : /Applications/Arion.app, remplacée seulement si c'est la nôtre.
  if (process.argv.includes("--installer")) {
    const cible = "/Applications/Arion.app";
    if (fs.existsSync(cible)) {
      const id = lancer("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleIdentifier", path.join(cible, "Contents", "Info.plist")]).toString().trim();
      if (id !== "fr.arion.poste") throw new Error(cible + " existe et n'est pas le poste Arion (" + id + ") : rien n'est remplacé.");
      fs.rmSync(cible, { recursive: true, force: true });
    }
    lancer("ditto", [appli, cible]);
    console.log("Installée : " + cible + " (Launchpad, Spotlight, ou glisser dans le Dock)");
  }
}
