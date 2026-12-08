// Coque Electron du poste de perçage Arion.
//
// Sert la page de app/ (index.html, modele.js, arion/) sous l'origine app://poste, avec ses
// bibliothèques en local (la démo ne dépend pas du réseau pour Plotly ni supabase-js) et la
// config Supabase lue dans un fichier d'environnement : `npm start` vise le projet du .env
// racine, `npm run start:prod` celui de ../.env.prod. Seules l'URL et la clé publique partent
// vers la page ; une clé secrète est refusée (même contrôle que le build Netlify,
// app/build-config.js).
//
// Empaquetée par empaqueter.js (Arion.app, ouverte d'un double-clic), l'app trouve la page
// dans Contents/Resources/page et la config, déjà vérifiée, dans Contents/Resources/config.json.

"use strict";
const { app, BrowserWindow, protocol, session, dialog, shell } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const crypto = require("node:crypto");

const APP_DIR = app.isPackaged ? path.join(process.resourcesPath, "page") : path.resolve(__dirname, "..", "app");
const ORIGINE = "app://poste";
const NM = path.join(__dirname, "node_modules");
// Adresses CDN de index.html → copies locales. Si la page change de version, le démarrage
// échoue avec un message clair plutôt que de charger une bibliothèque par le réseau.
const CDN = {
  "https://cdn.jsdelivr.net/npm/plotly.js-dist-min@2.35.2/plotly.min.js": "vendor/plotly.min.js",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js": "vendor/supabase.min.js",
};
const VENDOR = {
  // version « strict » de Plotly : même API, sans génération de code, compatible avec la CSP
  "plotly.min.js": path.join(NM, "plotly.js-strict-dist-min", "plotly-strict.min.js"),
  "supabase.min.js": path.join(NM, "@supabase", "supabase-js", "dist", "umd", "supabase.js"),
};
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png",
};

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
app.enableSandbox();
// Electron met le nom de l'app (« Arion · Poste de perçage ») dans le User-Agent. Ses
// caractères non ASCII font échouer protocol.handle sur chaque fichier demandé par la page
// (« Cannot convert argument to a ByteString »). On les retire du seul User-Agent : le nom
// reste, avec lui le dossier de données de l'app.
app.userAgentFallback = app.userAgentFallback.replace(/[^\x20-\x7e]/g, "");

// ------------------------------------------------------------------ configuration

function chargerConfig() {
  if (app.isPackaged) {
    // écrite par empaqueter.js : seulement l'URL et la clé publique, contrôlées au build
    const f = path.join(process.resourcesPath, "config.json");
    const { url, key } = JSON.parse(fs.readFileSync(f, "utf8"));
    if (!url || !key) throw new Error("config.json incomplet dans l'app : relancer empaqueter.js.");
    return { url, key, notes: [] };
  }
  const { resoudreConfig } = require("../app/build-config.js");
  const i = process.argv.indexOf("--env");
  const fichier = i > 0 ? process.argv[i + 1] : process.env.ARION_ENV;
  if (fichier) {
    const p = path.resolve(process.cwd(), fichier);
    if (!fs.existsSync(p)) throw new Error("fichier d'environnement introuvable : " + p);
    process.loadEnvFile(p);
  }
  const c = resoudreConfig(process.env, "du fichier d'environnement (" + (fichier || "aucun fichier donné") + ")");
  // le reste du fichier (clé secrète, mots de passe…) n'a rien à faire dans ce processus
  for (const k of Object.keys(process.env)) if (/SECRET|PASSWORD|POOLER|SERVICE_ROLE/i.test(k)) delete process.env[k];
  return c;
}

// ------------------------------------------------------------------ page et fichiers servis

function page(config) {
  let html = fs.readFileSync(path.join(APP_DIR, "index.html"), "utf8");
  for (const [cdn, local] of Object.entries(CDN)) {
    if (!html.includes('"' + cdn + '"')) throw new Error("index.html ne charge plus " + cdn + " : mettre à jour CDN dans desktop/main.js.");
    html = html.replaceAll('"' + cdn + '"', '"' + local + '"');
  }
  // empreintes des scripts en ligne
  const empreintes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => "'sha256-" + crypto.createHash("sha256").update(m[1], "utf8").digest("base64") + "'");
  const csp = [
    "default-src 'none'",
    "script-src 'self' " + empreintes.join(" "),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "worker-src blob:",
    "connect-src 'self' " + config.url + " " + config.url.replace(/^https:/, "wss:"),
    "object-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join("; ");
  return { html, csp };
}

function reponse(corps, type, extra = {}) {
  return new Response(corps, { headers: { "content-type": type, "cache-control": "no-store", ...extra } });
}

function servir(config) {
  return async (req) => {
    const u = new URL(req.url);
    if (u.host !== "poste" || req.method !== "GET") return new Response("Interdit", { status: 403 });
    const p = decodeURIComponent(u.pathname);
    try {
      if (p === "/" || p === "/index.html") {
        const { html, csp } = page(config);
        return reponse(html, TYPES[".html"], { "content-security-policy": csp });
      }
      if (p === "/config.js") {
        return reponse("// Servi par desktop/main.js depuis le fichier d'environnement.\nwindow.SUPABASE_CONFIG = " +
          JSON.stringify({ url: config.url, key: config.key }) + ";\n", TYPES[".js"]);
      }
      if (p.startsWith("/vendor/")) {
        const nom = p.slice("/vendor/".length), f = VENDOR[nom];
        if (!f) return new Response("Introuvable", { status: 404 });
        return reponse(await fsp.readFile(f, "utf8"), TYPES[".js"]);
      }
      if (p === "/modele.js" || p.startsWith("/arion/")) {
        const f = path.resolve(APP_DIR, "." + p);
        if (!f.startsWith(APP_DIR + path.sep)) return new Response("Interdit", { status: 403 });
        return reponse(await fsp.readFile(f), TYPES[path.extname(f)] || "application/octet-stream");
      }
      return new Response("Introuvable", { status: 404 });
    } catch (err) {
      if (err.code === "ENOENT") return new Response("Introuvable", { status: 404 });
      console.error("app://", p, err.message);
      return new Response(err.message, { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
    }
  };
}

// ------------------------------------------------------------------ fenêtre

function creerFenetre() {
  const win = new BrowserWindow({
    width: 1440, height: 920, minWidth: 1024, minHeight: 700, show: false,
    title: "Arion · Drilling station", backgroundColor: "#f4f5f6",
    webPreferences: {
      partition: "persist:poste",
      contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true,
      devTools: !app.isPackaged, spellcheck: false,
    },
  });
  win.once("ready-to-show", () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => { if (!url.startsWith(ORIGINE + "/")) e.preventDefault(); });
  win.webContents.on("will-attach-webview", (e) => e.preventDefault());
  win.loadURL(ORIGINE + "/");
  return win;
}

app.whenReady().then(() => {
  let config;
  try {
    config = chargerConfig();
  } catch (err) {
    dialog.showErrorBox("Configuration Supabase", err.message);
    app.exit(1);
    return;
  }
  config.notes.forEach((n) => console.log(n));
  const ses = session.fromPartition("persist:poste");
  ses.protocol.handle("app", servir(config));
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(permission === "clipboard-sanitized-write"));
  ses.setPermissionCheckHandler((wc, permission) => permission === "clipboard-sanitized-write");
  creerFenetre();
  app.on("activate", () => { if (!BrowserWindow.getAllWindows().length) creerFenetre(); });
});
app.on("window-all-closed", () => app.quit());
