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

// Lecteur d'export (fichiers synthétiques, export réel anonymisé) : test/lire-export.js.
function lecteur() {
  const bac = { self: {}, TextDecoder, console };
  vm.createContext(bac);
  vm.runInContext(readFileSync(path.join(ici, "lire-export.js"), "utf8") + "\n;globalThis.__parse = parse;", bac);
  return bac.__parse;
}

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

test("codes d'arrêt : fins programmées normales, boutons et sécurités anormaux (note Rev 4)", () => {
  assert.deepEqual(M.bitsAnormaux(2048), []);
  assert.deepEqual(M.bitsAnormaux(1), []);
  for (const ok of [4, 8, 64, 4096, 8192, 524288]) assert.deepEqual(M.bitsAnormaux(ok), [], "code " + ok + " : fin d'étape OK");
  assert.deepEqual(M.bitsAnormaux(512), [512]);
  assert.deepEqual(M.bitsAnormaux(196608), [65536, 131072]);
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

test("décisions : sans référence et cycle signalé sans alerte, trou à risque alerté", () => {
  const rows = fabriquer();
  const items = M.preparer(rows, ctx);
  const m = M.modeleEcart(items);
  const jamais = () => 1;   // pas de tirage d'audit
  const premier = M.decider(m, items[0], { aleatoire: jamais });
  assert.equal(premier.motif, "reference");
  assert.equal(premier.demande, false, "un trou sans référence n'est pas une alerte");
  const stop = items.find((it) => it.interrompu.oui && it.nRef >= 10);
  const d = M.decider(m, stop, { aleatoire: jamais });
  assert.equal(d.motif, "interrompu");
  assert.equal(d.demande, false, "la perceuse l'a signalé : pas d'alerte du poste");
  assert.equal(d.alerte, false);
  assert.match(d.raisons[0], /blue button/);
  // nouvel outil, moins de 10 trous : jugé sur la recette tous outils confondus
  const neuf = items.find((it) => it.row.essai.startsWith("DT00012") && it.nRef === 3 && !it.interrompu.oui);
  const dn = M.decider(m, neuf, { aleatoire: jamais });
  assert.notEqual(dn.motif, "reference");
  assert.ok(dn.raisons.some((r) => /across all tools/.test(r)));
  const risques = items.filter((it) => it.row.anomaly !== "aucune" && it.nRef >= 10);
  const vus = risques.filter((it) => M.decider(m, it, { aleatoire: jamais }).alerte).length;
  assert.ok(vus / risques.length >= 0.8, "v0 voit " + vus + " trous à risque sur " + risques.length);
  const r = M.decider(m, risques[0], { aleatoire: jamais });
  assert.match(r.raisons[0], /^Layer 3 · (mean|max) torque/);
  assert.match(r.raisons[0], /standard deviations/);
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
  assert.match(M.expliquer(b[i].detail)[0], /^Layer 2 · drilled thickness −/);
});

test("épaisseur : le trou plus épais que d'habitude alerte, une limite de couches déplacée non", () => {
  const rows = fabriquer({ essais: 1, parEssai: 60, part: 0, interrompus: 0 });
  const i = 50, jamais = () => 1;
  const avec = (d1, d3 = 0) => {
    const its = M.preparer(rows.map((r, j) => (j === i ? { ...r, e1_distance_m2: r.e1_distance_m2 + d1, e3_distance_m2: r.e3_distance_m2 + d3 } : r)), ctx);
    return M.decider(M.modeleEcart(its), its[i], { aleatoire: jamais });
  };
  const d = avec(1.5);
  assert.equal(d.motif, "epaisseur");
  assert.match(d.raisons[0], /^Total drilled thickness .* mm usually \(deviation .* mm, tolerance .* mm\)$/);
  assert.match(d.raisons[1], /^Layer 1 · drilled thickness /);
  assert.notEqual(avec(0.4).motif, "epaisseur");
  // la couche 1 finit 1,2 mm plus bas, la couche 3 est d'autant plus courte : même trou
  assert.equal(avec(1.2, -1.2).alerte, false);
});

test("série : des trous consécutifs qui s'écartent pareil ne donnent qu'une alerte, au premier", () => {
  const rows = fabriquer({ essais: 1, parEssai: 60, part: 0, interrompus: 0 })
    .map((r, j) => (j >= 50 && j <= 52 ? { ...r, e3_couple_moy_a: r.e3_couple_moy_a * 1.45, e3_couple_max_a: r.e3_couple_max_a * 1.6 } : r));
  const its = M.preparer(rows, ctx), m = M.modeleEcart(its), jamais = () => 1;
  const d = [50, 51, 52, 53].map((i) => M.decider(m, its[i], { aleatoire: jamais }));
  assert.equal(d[0].alerte, true, "le premier trou de la série alerte");
  assert.deepEqual(d.slice(1, 3).map((x) => [x.motif, x.alerte, x.demande]), [["serie", false, false], ["serie", false, false]]);
  assert.match(d[1].raisons[0], /first hole of the series/);
  assert.ok(d[1].raisons.some((r) => /Layer 3 · (mean|max) torque/.test(r)), "l'écart reste expliqué");
  assert.notEqual(d[3].motif, "serie");
  // au poste, un trou arrivé seul face à l'historique : même règle
  const live = M.evaluerTrou(rows[51], rows, ctx);
  assert.equal(M.decider(m, live, { aleatoire: jamais }).motif, "serie");
  // un trou de série est jugé : il compte pour la dérive, sans être une alerte
  assert.deepEqual(M.derive(d, { fenetre: 4 }).n, 4);
});

// ------------------------------------------------------------------ usure des forets

const PROGRAMME_TI_CF_TI = [
  { step_nb: 1, step_on: true, rpm: 516, feed_mm_tr: 0.04 },
  { step_nb: 2, step_on: true, rpm: 1600, feed_mm_tr: 0.1 },
  { step_nb: 3, step_on: true, rpm: 516, feed_mm_tr: 0.03 },
];
// Forets percés l'un après l'autre, même recette Ti/CF/Ti : poussée de la 1re couche de titane
// au départ v0, qui gagne la part `vitesse` de v0 tous les 10 trous (bruit de 3 %).
function forets(specs, graine = 3) {
  const r = alea(graine), rows = [];
  let t = Date.UTC(2017, 7, 29, 6);
  specs.forEach(([v0, vitesse, n = 30], g) => {
    for (let i = 0; i < n; i++) {
      t += 600000;
      const v = v0 * (1 + (vitesse * i) / 10) * (1 + 0.03 * gauss(r));
      rows.push({
        key: "F" + g + "-" + i, started_at: new Date(t).toISOString().slice(0, 19), cycle_ok: "OK", essai: "DT0002" + g + " - acme foret Ø9.5",
        e1_poussee_moy_a: v, e1_stop_code: 2048, e2_poussee_moy_a: 0.1, e2_stop_code: 1, e3_poussee_moy_a: 0.8 * v, e3_stop_code: 2048,
      });
    }
  });
  return rows;
}
const ctxUsure = { ...ctx, signature: () => "516/0.04 → 1600/0.1 → 516/0.03", titane: () => M.titaneDuProgramme(PROGRAMME_TI_CF_TI) };

test("matériau des couches : colonne matiere, sinon la vitesse (titane sous 1 000 tr/min)", () => {
  assert.equal(M.matiereEtape({ rpm: 516 }), "titane");
  assert.equal(M.matiereEtape({ rpm: "1600" }), "composite");
  assert.equal(M.matiereEtape({ rpm: 516, matiere: "composite" }), "composite");
  assert.equal(M.matiereEtape({}), null);
  assert.deepEqual(M.titaneDuProgramme(PROGRAMME_TI_CF_TI), { etapes: [1, 3], reglage: "516/0.04 · 516/0.03" });
  assert.deepEqual(M.titaneDuProgramme([{ step_nb: 2, rpm: 450, feed_mm_tr: 0.04 }, { step_nb: 1, rpm: 1504, feed_mm_tr: 0.06 }]).etapes, [2]);
  assert.equal(M.titaneDuProgramme([{ step_nb: 1, rpm: 1600, feed_mm_tr: 0.1 }]), null);
  assert.equal(M.titaneDuProgramme([{ step_nb: 1, step_on: false, rpm: 516 }]), null);
});

test("usure : vitesse retrouvée malgré des trous aberrants, foret rapide signalé face aux précédents", () => {
  const rows = forets([[0.3, 0.4], [0.25, 0.5], [0.3, 0.3], [0.2, 1.6]]);
  const k = (key) => rows.findIndex((r) => r.key === key);
  rows[k("F0-1")].e1_poussee_moy_a *= 3; rows[k("F0-4")].e1_poussee_moy_a *= 3;   // deux trous aberrants
  rows[k("F1-3")].e1_stop_code = 1024;   // couche de titane arrêtée : mesure écartée
  rows[k("F3-14")].e3_stop_code = 1024;  // 15e trou du foret rapide interrompu en fin de cycle
  const f = M.usureForets(rows, ctxUsure);
  assert.equal(f.length, 4);
  [0.4, 0.5, 0.3, 1.6].forEach((v, i) => assert.ok(Math.abs(f[i].vitesse - v) < 0.15, "foret " + i + " : " + f[i].vitesse.toFixed(2) + " pour " + v));
  assert.equal(f[1].n, 29, "la mesure arrêtée ne compte pas");
  // les 3 premiers forets n'ont pas assez de forets avant eux pour être comparés
  assert.deepEqual(f.slice(0, 3).map((x) => [x.nAvant, x.alerte]), [[0, undefined], [1, undefined], [2, undefined]]);
  assert.equal(f[3].nAvant, 3);
  assert.ok(Math.abs(f[3].reference - 0.4) < 0.1 && f[3].rapport > 3, "rapport " + f[3].rapport);
  assert.equal(f[3].alerte, true);
  assert.equal(f[3].cleAlerte, "F3-15", "l'alerte part au premier trou mené à son terme après la mesure");
  // un foret aussi rapide que les précédents n'est pas signalé
  assert.equal(M.usureForets(forets([[0.3, 0.4], [0.25, 0.5], [0.3, 0.3], [0.2, 0.6]]), ctxUsure)[3].alerte, false);
  // la comparaison est causale : un foret n'est comparé qu'aux forets mesurés avant lui
  assert.equal(M.usureForets(forets([[0.2, 1.6], [0.3, 0.4], [0.25, 0.5], [0.3, 0.3]]), ctxUsure)[0].alerte, undefined);
});

test("usure : une seule alerte pour le foret, à la maintenance, sur le trou où elle est connue", () => {
  const rows = forets([[0.3, 0.4], [0.25, 0.5], [0.3, 0.3], [0.2, 1.6]]);
  const its = M.preparer(rows, ctxUsure), m = M.modeleEcart(its), jamais = () => 1;
  const usure = its.map((it) => [it.key, M.decider(m, it, { aleatoire: jamais })]).filter(([, d]) => d.motif === "usure");
  assert.equal(usure.length, 1);
  const [cle, d] = usure[0];
  assert.equal(cle, "F3-14");
  assert.equal(d.alerte, true); assert.equal(d.demande, true);
  assert.match(d.raisons[0], /^Drill bit “DT00023 - acme foret Ø9\.5”: over its first 15 holes, its thrust in titanium rises by \+1\d\d%/);
  assert.match(d.raisons[1], /times the median rate of the 3 drill bits tested before it/);
  assert.equal(M.MOTIFS.usure, "Fast-wearing drill bit");
  // sans couches de titane connues, pas de suivi d'usure
  assert.ok(M.preparer(rows, ctx).every((it) => !it.usure));
});

test("diagnostic : la couche en cause et l'épaisseur du trou, rien pour un trou non jugé", () => {
  const items = M.preparer(fabriquer(), ctx), m = M.modeleEcart(items), jamais = () => 1;
  const alerte = items.find((it) => it.row.anomaly !== "aucune" && it.nRef >= 10 && ["modele", "hors_domaine"].includes(M.decider(m, it, { aleatoire: jamais }).motif));
  const g = M.diagnostic(m, alerte);
  assert.deepEqual(g.couches.map((k) => k.etape), [1, 2, 3]);
  const c3 = g.couches.find((k) => k.etape === 3);
  assert.equal(c3.ecart, true, "la couche 3 (couple anormal) est en cause");
  assert.match(c3.signal, /torque$/);
  assert.ok(c3.z > Math.min(m.seuil, m.zHorsDomaine) && c3.x > c3.med);
  assert.equal(g.epaisseur.ecart, false);
  assert.equal(g.foret, null, "sans suivi d'usure, pas de foret");
  const calme = items.find((it) => it.nRef >= 10 && !it.interrompu.oui && M.decider(m, it, { aleatoire: jamais }).motif === null);
  assert.ok(M.diagnostic(m, calme).couches.every((k) => !k.ecart), "un trou sans alerte n'a aucune couche en cause");
  assert.equal(M.diagnostic(m, items[0]), null, "pas de référence");
  assert.equal(M.diagnostic(m, items.find((it) => it.interrompu.oui && it.nRef >= 10)), null, "cycle signalé par la perceuse");
});

test("diagnostic : le foret du trou, jugé à son 15e trou, en cause s'il s'use vite", () => {
  const foretDe = (rows, cle) => {
    const its = M.preparer(rows, ctxUsure);
    return M.diagnostic(M.modeleEcart(its), its.find((it) => it.key === cle), M.usureForets(rows, ctxUsure)).foret;
  };
  const rows = forets([[0.3, 0.4], [0.25, 0.5], [0.3, 0.3], [0.2, 1.6]]);
  assert.deepEqual(foretDe(rows, "F3-5"), { outil: rows.find((r) => r.key === "F3-5").essai, rang: 6, nMesure: 15, vitesse: null, nAvant: 0, rapport: null, ecart: false });
  const vite = foretDe(rows, "F3-20");
  assert.equal(vite.rang, 21);
  assert.equal(vite.ecart, true);
  assert.equal(vite.nAvant, 3);
  assert.ok(vite.rapport > 3);
  const seul = foretDe(rows, "F1-20");   // un seul foret mesuré avant lui : pas de comparaison
  assert.ok(seul.vitesse > 0 && seul.rapport === null && !seul.ecart);
  const normal = foretDe(forets([[0.3, 0.4], [0.25, 0.5], [0.3, 0.3], [0.2, 0.6]]), "F3-20");
  assert.ok(normal.rapport > 0 && normal.rapport < 2 && !normal.ecart);
});

// Les 600 trous synthétiques (scripts/generer_synthetiques.py, vérité terrain jointe) : le
// poste attrape les défauts que la perceuse laisse passer, sans alerter partout.
const dosSyn = path.join(racine, "donnees", "synthetiques");
test("synthétique : défauts silencieux attrapés, peu de fausses alertes, aucune sur les cycles signalés", { skip: !existsSync(path.join(dosSyn, "verite_terrain.csv")) && "données synthétiques absentes" }, async () => {
  const { readdirSync } = await import("node:fs");
  const parse = lecteur();
  const lignes = readFileSync(path.join(dosSyn, "verite_terrain.csv"), "utf8").trim().split("\n");
  const ent = lignes[0].split(","), verite = new Map();
  for (const l of lignes.slice(1)) { const v = l.split(","); verite.set(v[0], Object.fromEntries(ent.map((k, i) => [k, v[i]]))); }
  const rows = readdirSync(dosSyn).filter((f) => f.endsWith(".xls")).map((f) => {
    const out = parse(readFileSync(path.join(dosSyn, f), "utf8"), f, true), vt = verite.get(f);
    return { ...out.summary, key: f, _sig: M.signature(M.etapesDuProgramme(out.program)), _tete: vt.head_tag_uid, anomaly: vt.anomaly };
  });
  const items = M.preparer(rows, { signature: (r) => r._sig, outil: (r) => r._tete });
  const jamais = () => 1;
  const bilan = (m) => {
    let silencieux = 0, vus = 0, sains = 0, fausses = 0, alertesSignales = 0;
    for (const it of items) {
      const d = M.decider(m, it, { aleatoire: jamais });
      if (it.interrompu.oui) { if (d.alerte) alertesSignales++; continue; }
      if (it.row.anomaly === "aucune") { sains++; if (d.alerte) fausses++; } else { silencieux++; if (d.alerte) vus++; }
    }
    return { silencieux, vus, sains, fausses, alertesSignales };
  };
  // Défauts simulés par nous : ces chiffres disent seulement que le poste retrouve nos
  // hypothèses. Depuis le 2026-12-07 (épaisseur jugée sur le total du trou, une alerte par
  // série, réglés sur les vraies données), les défauts d'épaisseur simulés sur une seule
  // couche de moins de 1,6 mm passent sous la variation habituelle du total : 3 ratés de plus.
  // Isolation Forest : 13 sur 22, 6 fausses alertes sur 573 (avant : 16 et 8)
  const f = bilan(M.modeleForet(items));
  assert.equal(f.alertesSignales, 0);
  assert.ok(f.vus >= 12, "forêt · défauts silencieux vus : " + f.vus + " sur " + f.silencieux);
  assert.ok((1000 * f.fausses) / f.sains <= 15, "forêt · fausses alertes : " + f.fausses + " sur " + f.sains + " trous sains");
  // le score statistique, champion au lancement : 15 sur 22, 5 fausses alertes (avant : 18 et 7)
  const s = bilan(M.modeleEcart(items));
  assert.ok(s.vus >= 14 && (1000 * s.fausses) / s.sains <= 15, "score d'écart : " + s.vus + " vus, " + s.fausses + " fausses alertes");
  // cycle de vie, vérité terrain comme arbitre : aucun challenger ne bat les stats sur les
  // 300 trous récents (stats 6/11 et 1 fausse alerte, forêt 6/11 et 11, logistique 7/11 et 4)
  const y = items.map((it) => M.etiquette(it.row, null));
  const r = M.cycleDeVie(items, y, { champion: "ecart" });
  assert.equal(r.modele.type, "ecart", r.raison);
  assert.equal(r.duel.length, 3);
  assert.ok(r.duel.every((d) => d.disponible), "les trois modèles concourent");
});

test("cycle de vie : le challenger ne remplace le champion que s'il fait mieux, avec des étiquettes", () => {
  const rows = fabriquer({ essais: 4, parEssai: 120, graine: 9 });
  const items = M.preparer(rows, ctx);
  // sans étiquettes : rien pour arbitrer, le champion reste et il est réentraîné
  const sans = M.cycleDeVie(items, items.map(() => null), { champion: "ecart", recents: 200 });
  assert.equal(sans.modele.type, "ecart");
  assert.match(sans.raison, /not enough labeled defects/);
  const y = items.map((it) => M.etiquette(it.row, null));
  // à égalité (tous voient les 6 défauts sans fausse alerte), le champion reste
  const egal = M.cycleDeVie(items, y, { champion: "ecart", recents: 200 });
  assert.equal(egal.modele.type, "ecart");
  assert.match(egal.raison, /remains the best/);
  // budget d'alertes nul et règles coupées : les modèles sans étiquettes ne voient presque
  // rien ; la régression, apprise sur les étiquettes, voit les 6 défauts sans fausse alerte et
  // prend la place
  const r = M.cycleDeVie(items, y, { champion: "ecart", recents: 200, partAlertes: 0, zHorsDomaine: Infinity, tolEpaisseur: Infinity });
  assert.equal(r.modele.type, "logistique", r.raison);
  assert.equal(r.change, true);
  const [k, , l] = r.duel;
  assert.ok(l.vus > k.vus && l.fausses <= k.fausses);
});

test("dérive : alerte au-delà du double du budget sur les derniers trous jugés", () => {
  const calme = Array.from({ length: 100 }, (_, i) => ({ alerte: i % 50 === 0, motif: i % 50 === 0 ? "modele" : null }));
  assert.equal(M.derive(calme).alerte, false);
  const emballe = Array.from({ length: 100 }, (_, i) => ({ alerte: i % 10 === 0, motif: i % 10 === 0 ? "modele" : null }));
  const d = M.derive(emballe);
  assert.equal(d.alerte, true);
  assert.equal(d.taux, 0.1);
  // les cycles signalés et les trous sans référence ne comptent pas
  const signales = emballe.concat(Array.from({ length: 300 }, () => ({ alerte: false, motif: "interrompu" })));
  assert.equal(M.derive(signales).alerte, true);
  // trop peu de trous jugés : pas de verdict de dérive
  assert.equal(M.derive(emballe.slice(0, 20)).alerte, false);
});

test("Isolation Forest : reproductible, attrape les trous chargés, pas les forets neufs", () => {
  const rows = fabriquer({ essais: 4, parEssai: 90, graine: 5 });
  const items = M.preparer(rows, ctx), jamais = () => 1;
  const m = M.modeleForet(items);
  assert.equal(m.type, "foret");
  const m2 = M.modeleForet(items);
  assert.equal(JSON.stringify(m2.foret), JSON.stringify(m.foret), "même historique, même forêt");
  assert.equal(m2.seuil, m.seuil);
  const risques = items.filter((it) => it.row.anomaly !== "aucune" && it.nRef >= 10);
  const vus = risques.filter((it) => M.decider(m, it, { aleatoire: jamais }).alerte).length;
  assert.ok(vus / risques.length >= 0.8, "la forêt voit " + vus + " trous à risque sur " + risques.length);
  const sains = items.filter((it) => it.row.anomaly === "aucune" && !it.interrompu.oui && it.nRef >= 10);
  const s = sains.map((it) => M.scoreForet(m, it.x)).sort((a, b) => a - b);
  for (const it of risques) assert.ok(M.scoreForet(m, it.x) > s[Math.floor(s.length / 2)], "un trou chargé s'isole plus qu'un trou ordinaire");
  // foret neuf : nettement moins de charge partout, ce n'est pas un défaut
  const i = 300, neuf = rows.map((r, j) => (j === i ? { ...r, e1_couple_moy_a: r.e1_couple_moy_a * 0.6, e3_couple_moy_a: r.e3_couple_moy_a * 0.6, e1_couple_max_a: r.e1_couple_max_a * 0.6 } : r));
  const its = M.preparer(neuf, ctx);
  assert.notEqual(M.decider(M.modeleForet(its), its[i], { aleatoire: jamais }).motif, "modele");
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

// ------------------------------------------------------------------ export réel

test("un export réel donne des mesures et une recette exploitables", { skip: !existsSync(path.join(racine, "donnees", "fichier_ano.xls")) && "export réel absent" }, () => {
  const texte = readFileSync(path.join(racine, "donnees", "fichier_ano.xls"), "utf8");
  const out = lecteur()(texte, "fichier_ano.xls", true);
  const sig = M.signature(M.etapesDuProgramme(out.program));
  assert.equal(sig, "516/0.04 → 1600/0.1 → 516/0.03");
  const mes = M.mesures(out.summary);
  assert.equal(mes.length, 3);
  for (const e of mes) for (const s of M.SIGNAUX) assert.ok(Number.isFinite(e[s.k]), "e" + e.n + "_" + s.k + " manquant");
  assert.equal(M.interrompu(out.summary).oui, false);
});
