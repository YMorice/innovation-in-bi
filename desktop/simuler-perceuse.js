// Perceuse simulée : écrit des exports de cycles, un par un, dans le dossier que surveille
// le poste de perçage, comme le ferait le boîtier d'une perceuse branchée au réseau.
//
//   npm run perceuse -- <dossier surveillé> [options]
//
//   --source <dossier|fichier>  exports à rejouer (défaut : ../donnees/synthetiques)
//   --essai "<nom de dossier>"  sous-dossier d'essai à créer, ex. "DT00012 - acme foret Ø8.5"
//   --intervalle <secondes>     délai entre deux cycles (défaut : 6)
//   --nombre <n>                nombre de cycles à écrire (défaut : 5)
//   --hasard                    tirer les exports au hasard plutôt que dans l'ordre
//
// Chaque fichier est d'abord écrit sous un nom provisoire (.part), puis renommé : le poste
// ne voit jamais un fichier à moitié écrit.

"use strict";
const fs = require("node:fs");
const path = require("node:path");

function options(argv) {
  const o = { source: path.join(__dirname, "..", "donnees", "synthetiques"), intervalle: 6, nombre: 5, hasard: false, essai: null, cible: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--source") o.source = argv[++i];
    else if (a === "--essai") o.essai = argv[++i];
    else if (a === "--intervalle") o.intervalle = Number(argv[++i]);
    else if (a === "--nombre") o.nombre = Number(argv[++i]);
    else if (a === "--hasard") o.hasard = true;
    else if (!o.cible) o.cible = a;
  }
  return o;
}

const o = options(process.argv.slice(2));
if (!o.cible) {
  console.error("Usage : npm run perceuse -- <dossier surveillé> [--source …] [--essai …] [--intervalle 6] [--nombre 5] [--hasard]");
  process.exit(1);
}
const source = path.resolve(process.cwd(), o.source);
const fichiers = fs.statSync(source).isDirectory()
  ? fs.readdirSync(source).filter((f) => /\.(xls|txt|tsv)$/i.test(f)).sort().map((f) => path.join(source, f))
  : [source];
if (!fichiers.length) { console.error("Aucun export (.xls, .txt, .tsv) dans " + source); process.exit(1); }
const dossier = path.resolve(process.cwd(), o.cible, o.essai || "");
fs.mkdirSync(dossier, { recursive: true });

let n = 0;
function percer() {
  const f = o.hasard ? fichiers[Math.floor(Math.random() * fichiers.length)] : fichiers[n % fichiers.length];
  const nom = path.basename(f), provisoire = path.join(dossier, nom + ".part");
  fs.copyFileSync(f, provisoire);
  fs.renameSync(provisoire, path.join(dossier, nom));
  n++;
  console.log(new Date().toLocaleTimeString("fr-FR") + "  cycle " + n + "/" + o.nombre + " écrit : " + path.join(o.essai || "", nom));
  if (n < o.nombre) setTimeout(percer, o.intervalle * 1000);
}
console.log("Perceuse simulée → " + dossier + " (" + fichiers.length + " export(s) disponible(s))");
percer();
