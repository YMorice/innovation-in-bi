// Tests du modèle du poste de perçage (app/modele.js) : node --test desktop/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ici = path.dirname(fileURLToPath(import.meta.url));
const racine = path.resolve(ici, "..", "..");
const M = createRequire(import.meta.url)(path.join(racine, "app", "modele.js"));

// ------------------------------------------------------------------ jeu de trous fabriqué

function alea(graine) {
  let a = graine >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r()); }

// Trois essais (outils) sur la même recette Ti/Al/Ti ; une part de trous à risque (couple de
// la couche 3 anormal) et quelques cycles interrompus au bouton bleu.
function fabriquer({ essais = 4, parEssai = 90, part = 0.06, interrompus = 0.03, graine = 7 } = {}) {
  const r = alea(graine), rows = [];
  let t = Date.UTC(2017, 7, 29, 6);
  for (let g = 0; g < essais; g++) {
    const niveau = 1 + 0.15 * g;   // chaque fournisseur a son propre niveau de couple
    for (let i = 0; i < parEssai; i++) {
      t += 600000;
      const risque = i >= 12 && r() < part, stop = !risque && i >= 12 && r() < interrompus;
      const row = {
        key: "B|" + g + "-" + i, started_at: new Date(t).toISOString().slice(0, 19), cycle_ok: stop ? "NOK" : "OK",
        essai: "DT0001" + g + " - acme" + g + " foret Ø8.5", head_uid: "H1", nb_etapes: 3,
        anomaly: risque ? "bourrage_copeaux" : "aucune", _sig: "516/0.04 → 1600/0.1 → 516/0.03",
      };
      const couches = [[5.7, 0.28, 13.4, 0.64, 15, 45], [3.0, 0.14, 7.6, 0.43, 4.3, 2.8], [4.3, 0.13, 10.7, 0.46, 11.9, 52]];
      couches.forEach((v, j) => {
        const n = j + 1, f = (x, s) => x * (1 + s * gauss(r));
        row["e" + n + "_couple_moy_a"] = f(v[0] * niveau, 0.03);
        row["e" + n + "_poussee_moy_a"] = f(v[1] * niveau, 0.03);
        row["e" + n + "_couple_max_a"] = f(v[2] * niveau, 0.03);
        row["e" + n + "_m2_max_a"] = f(v[3], 0.03);
        row["e" + n + "_distance_m2"] = f(v[4], 0.02);
        row["e" + n + "_duree_s"] = f(v[5], 0.02);
        row["e" + n + "_stop_code"] = n === 2 ? 1 : 2048;
      });
      if (risque) { row.e3_couple_moy_a *= 1.45; row.e3_couple_max_a *= 1.6; }
      if (stop) { row.e3_stop_code = 1024; row.e3_distance_m2 *= 0.6; row.e3_duree_s *= 0.5; }
      rows.push(row);
    }
  }
  return rows;
}
const ctx = { signature: (row) => row._sig, outil: (row) => row.essai };

// ------------------------------------------------------------------ recette, essai, codes

test("la signature d'une recette est la même lue en base ou dans un fichier", () => {
  const fichier = {
    header: ["Step Nb", "Step On/Off", "Stroke (mm)", "RPM", "Feed (mm/s)", "Feed (mm/tr)"],
    rows: [["0,000", "0,000", "0,000", "0,000", "0,000", "Inf"], ["1,000", "1,000", "200,000", "516,000", "0,344", "0,040"],
      ["2,000", "1,000", "200,000", "1600,000", "2,667", "0,100"], ["3,000", "1,000", "200,000", "516,000", "0,258", "0,030"]],
  };
  const base = [{ step_nb: 1, step_on: true, rpm: 516, feed_mm_tr: 0.04 }, { step_nb: 2, step_on: true, rpm: 1600, feed_mm_tr: 0.1 }, { step_nb: 3, step_on: true, rpm: 516, feed_mm_tr: 0.03 }];
  const sig = "516/0.04 → 1600/0.1 → 516/0.03";
  assert.equal(M.signature(M.etapesDuProgramme(fichier)), sig);
  assert.equal(M.signature(base), sig);
  const enTable = { header: ["step_nb", "step_on", "rpm", "feed_mm_tr"], rows: base.map((s) => [String(s.step_nb), "true", String(s.rpm), String(s.feed_mm_tr)]) };
  assert.equal(M.signature(M.etapesDuProgramme(enTable)), sig);
});

test("l'essai se lit dans le chemin comme essai_lire_chemin", () => {
  assert.deepEqual(M.essaiDuChemin("exports/DT00012 - acme foret Ø8.5/f.xls"),
    { code: "DT00012", libelle: "DT00012 - acme foret Ø8.5", fournisseur: "ACME", designation: "foret", diametre_mm: 8.5 });
  const e = M.essaiDuChemin("DT00013 - müller foret étagé ø 6,8 mm/sous/f.xls");
  assert.equal(e.fournisseur, "MULLER");
  assert.equal(e.diametre_mm, 6.8);
  assert.equal(e.designation, "foret étagé");
  assert.equal(M.essaiDuChemin("f.xls"), null);
});

test("codes d'arrêt : fins programmées normales, boutons et sécurités anormaux", () => {
  assert.deepEqual(M.bitsAnormaux(2048), []);
  assert.deepEqual(M.bitsAnormaux(1), []);
  assert.deepEqual(M.bitsAnormaux(1024), [1024]);
  assert.deepEqual(M.bitsAnormaux(3072), [1024]);
  assert.deepEqual(M.bitsAnormaux(131074), [2, 131072]);
  assert.equal(M.interrompu({ cycle_ok: "OK", e1_stop_code: 2048, e3_stop_code: 1024 }).oui, true);
  assert.equal(M.interrompu({ cycle_ok: "NOK", e1_stop_code: 2048 }).oui, true);
  assert.equal(M.interrompu({ cycle_ok: "OK", e1_stop_code: 2048, e2_stop_code: 1 }).oui, false);
});

// ------------------------------------------------------------------ référence causale

test("la référence ne compte que les trous antérieurs menés à leur terme", () => {
  const rows = fabriquer({ essais: 1, parEssai: 40 });
  const a = M.preparer(rows, ctx);
  assert.equal(a[0].nRef, 0);
  const attendu = a.slice(0, 20).filter((it) => !it.interrompu.oui).length;
  assert.equal(a[20].nRef, attendu);
  // fausser un trou postérieur ne change rien aux écarts du 20e
  const avant = a[20].x.slice();
  const rows2 = rows.map((r, i) => (i === 30 ? { ...r, e1_couple_moy_a: 999 } : r));
  assert.deepEqual(M.preparer(rows2, ctx)[20].x, avant);
  // un cycle interrompu n'entre pas dans la référence des suivants
  const rows3 = rows.map((r, i) => (i === 15 ? { ...r, cycle_ok: "NOK", e1_couple_moy_a: 999 } : r));
  const b = M.preparer(rows3, ctx);
  assert.equal(b[16].nRef, M.preparer(rows, ctx)[16].nRef - (M.interrompu(rows[15]).oui ? 0 : 1));
});

test("evaluerTrou donne les mêmes écarts que preparer pour un trou de l'historique", () => {
  const rows = fabriquer({ essais: 2, parEssai: 50 });
  const tous = M.preparer(rows, ctx);
  const i = 70, seul = M.evaluerTrou(rows[i], rows, ctx);
  assert.equal(seul.nRef, tous[i].nRef);
  seul.x.forEach((v, j) => assert.ok(Math.abs(v - tous[i].x[j]) < 1e-9));
});

// ------------------------------------------------------------------ décision

test("décisions : premier article, cycle interrompu, trou à risque", () => {
  const rows = fabriquer();
  const items = M.preparer(rows, ctx);
  const m = M.modeleEcart(items);
  const jamais = () => 1;   // pas de tirage d'audit
  assert.equal(M.decider(m, items[0], { aleatoire: jamais }).motif, "reference");
  const stop = items.find((it) => it.interrompu.oui && it.nRef >= 10);
  const d = M.decider(m, stop, { aleatoire: jamais });
  assert.equal(d.motif, "interrompu");
  assert.match(d.raisons[0], /bouton bleu/);
  const risques = items.filter((it) => it.row.anomaly !== "aucune" && it.nRef >= 10);
  const vus = risques.filter((it) => M.decider(m, it, { aleatoire: jamais }).alerte).length;
  assert.ok(vus / risques.length >= 0.8, "v0 voit " + vus + " trous à risque sur " + risques.length);
  const r = M.decider(m, risques[0], { aleatoire: jamais });
  assert.match(r.raisons[0], /^Couche 3 · couple/);
  assert.match(r.raisons[0], /écarts types/);
  // audit : un trou sans alerte peut être tiré au hasard, sans être une alerte
  const calme = items.find((it) => it.nRef >= 10 && !it.interrompu.oui && !M.decider(m, it, { aleatoire: jamais }).demande);
  const audit = M.decider(m, calme, { aleatoire: () => 0 });
  assert.equal(audit.motif, "audit");
  assert.equal(audit.alerte, false);
  assert.equal(audit.demande, true);
});

test("écart extrême : un foret neuf (moins de charge) ne déclenche pas, une couche trop mince si", () => {
  const rows = fabriquer({ essais: 1, parEssai: 60, part: 0, interrompus: 0 });
  const i = 50;
  const neuf = rows.map((r, j) => (j === i ? { ...r, e1_poussee_moy_a: r.e1_poussee_moy_a * 0.5, e1_m2_max_a: r.e1_m2_max_a * 0.5, e2_m2_max_a: r.e2_m2_max_a * 0.5 } : r));
  const mince = rows.map((r, j) => (j === i ? { ...r, e2_distance_m2: r.e2_distance_m2 * 0.5 } : r));
  const jamais = () => 1;
  const a = M.preparer(neuf, ctx), b = M.preparer(mince, ctx);
  assert.ok(a[i].maxAbs > 6, "le foret neuf s'écarte bien de la référence");
  assert.notEqual(M.decider(M.modeleEcart(a), a[i], { aleatoire: jamais }).motif, "hors_domaine");
  assert.equal(M.decider(M.modeleEcart(b), b[i], { aleatoire: jamais }).motif, "hors_domaine");
  assert.match(M.expliquer(b[i].detail)[0], /^Couche 2 · épaisseur percée −/);
});

// ------------------------------------------------------------------ apprentissage et métriques

test("la régression logistique sépare des données séparables", () => {
  const X = [], y = [];
  for (let i = 0; i < 60; i++) { X.push([i < 30 ? -2 + i / 30 : 2 + (i - 30) / 30, 0]); y.push(i < 30 ? 0 : 1); }
  const m = M.entrainer(X, y, { l2: 0.1 });
  assert.ok(M.predire(m, [-2, 0]) < 0.05);
  assert.ok(M.predire(m, [2.5, 0]) > 0.95);
});

test("v1 : validation croisée par essai, seuil sous plafond de fausses alertes", () => {
  const rows = fabriquer({ essais: 5, parEssai: 100, graine: 11 });
  const items = M.preparer(rows, ctx);
  const y = rows.map((r) => M.etiquette(r, null));
  const res = M.modeleLogistique(items, y, { faMax: 34 });
  assert.ok(!res.erreur, res.erreur);
  assert.equal(new Set(res.cv.plis.map((p) => p.groupe)).size, 5);
  const a = M.auc(res.cv.oof, res.y);
  assert.ok(a > 0.9, "AUC hors pli " + a);
  assert.ok(res.choix.fa1000 <= 34);
  assert.ok(res.modele.sha && res.modele.sha.length === 8);
  // un trou rejoué est jugé par le modèle du pli qui n'a pas vu son essai
  const it = res.items[0];
  assert.equal(M.decider(res.modele, it, { aleatoire: () => 1 }).pli, it.groupeCV);
});

test("métriques : Wilson, règle de trois, coût", () => {
  const [lo, hi] = M.wilson(5, 10);
  assert.ok(Math.abs(lo - 0.2366) < 1e-3 && Math.abs(hi - 0.7634) < 1e-3);
  assert.equal(M.wilson(0, 10)[0], 0);
  const m = M.metriques([0.9, 0.1, 0.2, 0.8], [1, 0, 0, 1], 0.5);
  assert.equal(m.tp, 2); assert.equal(m.fp, 0); assert.equal(m.f1, 1);
  assert.equal(m.icFa1000[1], 3000 / 4);
  assert.equal(m.cout1000, 250 * (2 * M.COUTS.controle + 2 * M.COUTS.poste));
  assert.equal(M.auc([0.9, 0.1, 0.2, 0.8], [1, 0, 0, 1]), 1);
});

test("étiquettes : verdict d'abord, puis vérité terrain", () => {
  assert.equal(M.etiquette({ anomaly: "aucune" }, "non_conforme"), 1);
  assert.equal(M.etiquette({ anomaly: "bourrage_copeaux" }, "conforme"), 0);
  assert.equal(M.etiquette({ anomaly: "escalade" }, "escalade"), 1);
  assert.equal(M.etiquette({ anomaly: "aucune" }, null), 0);
  assert.equal(M.etiquette({}, null), null);
});

// ------------------------------------------------------------------ parité avec le worker de la page

test("un export lu par le worker de la page donne des mesures et une recette exploitables", { skip: !existsSync(path.join(racine, "donnees", "fichier_ano.xls")) && "export réel absent" }, () => {
  const html = readFileSync(path.join(racine, "app", "index.html"), "utf8");
  const src = /<script type="text\/plain" id="worker-src">([\s\S]*?)<\/script>/.exec(html)[1];
  const bac = { self: {}, TextDecoder, console };
  vm.createContext(bac);
  vm.runInContext(src + "\n;globalThis.__parse = parse;", bac);
  const texte = readFileSync(path.join(racine, "donnees", "fichier_ano.xls"), "utf8");
  const out = bac.__parse(texte, "fichier_ano.xls", true);
  const sig = M.signature(M.etapesDuProgramme(out.program));
  assert.equal(sig, "516/0.04 → 1600/0.1 → 516/0.03");
  const mes = M.mesures(out.summary);
  assert.equal(mes.length, 3);
  for (const e of mes) for (const s of M.SIGNAUX) assert.ok(Number.isFinite(e[s.k]), "e" + e.n + "_" + s.k + " manquant");
  assert.equal(M.interrompu(out.summary).oui, false);
});
