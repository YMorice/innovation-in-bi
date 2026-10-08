// Modèle du poste de perçage : faut-il demander à un humain de vérifier ce trou ?
//
// Chargé par l'app Electron (desktop/) à côté de index.html, et par les tests Node
// (desktop/test/) : fonctions pures, sans accès à la page ni à la base.
//
// Principe (voir le README, « Poste de perçage ») :
//   * un trou = une ligne résumé de cycle, telle que la produisent base.summary() (lecture en
//     base) et parse() (fichier de la perceuse) : champs e{n}_couple_moy_a, e{n}_distance_m2…
//     Les deux chemins donnent les mêmes champs, donc les mêmes mesures ;
//   * chaque trou est comparé à la référence de sa recette (réglages exacts des étapes) et de
//     son outil (essai), calculée sur les trous ANTÉRIEURS menés à leur terme : médiane et
//     écart absolu médian, étape par étape. Un trou n'est jamais jugé sur lui-même ni sur
//     des trous percés après lui ;
//   * les écarts (en écarts types robustes) sont résumés en 13 valeurs, comparables d'une
//     recette à 2 couches à une recette à 3 couches ;
//   * v0 « écart » : sans étiquettes, on alerte au-delà d'un seuil fixé par un budget
//     d'alertes. v1 « logistique » : régression logistique apprise sur les verdicts des
//     opérateurs (ou la vérité terrain des données synthétiques), seuil choisi pour
//     minimiser le coût attendu (chiffres des rapports du groupe) ;
//   * le modèle ne déclare jamais un trou conforme : il dit seulement s'il faut le faire
//     vérifier, et pourquoi.
//
// Ne sont jamais des entrées du modèle : les codes d'arrêt (un cycle interrompu est signalé
// par une règle), le diamètre, la vitesse et l'avance (ils désigneraient l'essai).

(function (racine, fabrique) {
  if (typeof module === "object" && module.exports) module.exports = fabrique();
  else racine.Modele = fabrique();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ------------------------------------------------------------------ constantes

  // Signaux par étape (une étape ≈ une couche de l'empilage). plancher : écart type minimal,
  // dans l'unité du signal (quantification des courants, bruit des durées).
  const SIGNAUX = [
    { k: "couple_moy_a", nom: "couple moyen", unite: "A", dec: 2, plancher: 0.1 },
    { k: "poussee_moy_a", nom: "poussée moyenne", unite: "A", dec: 3, plancher: 0.03 },
    { k: "couple_max_a", nom: "couple max", unite: "A", dec: 2, plancher: 0.15 },
    { k: "m2_max_a", nom: "poussée max", unite: "A", dec: 3, plancher: 0.05 },
    { k: "distance_m2", nom: "épaisseur percée", unite: "mm", dec: 2, plancher: 0.1 },
    { k: "duree_s", nom: "durée", unite: "s", dec: 1, plancher: 0.3 },
  ];
  const NOMS_CARAC = SIGNAUX.flatMap((s) => ["+" + s.k, "-" + s.k]).concat(["rms"]);

  // Coûts des rapports du groupe (reports/, « Perçage aéronautique KPIs et coûts ») :
  // contrôle de 5 min déclenché par une alerte ≈ 4 € ; trou raté repris au poste ≈ 167 € ;
  // trou raté découvert en aval 500 à 1 700 € (×3 à ×10), ×5 retenu ici.
  const COUTS = { controle: 4, poste: 167, aval: 835 };

  const PARAMS = {
    minN: 10,            // trous antérieurs requis pour juger (en deçà : premier article)
    zHorsDomaine: 6,     // écart extrême : vérification quel que soit le modèle
    tauxAudit: 0.02,     // part des trous sans alerte tirés au hasard pour vérification
    partAlertes: 0.03,   // v0 : budget d'alertes (≈ 34 fausses alertes pour 1 000 trous, seuil de rentabilité des rapports)
    faMax: 34,           // v1 : plafond de fausses alertes pour 1 000 trous
    l2: 10,              // pénalité forte : peu de trous à risque (AUC hors pli 0,89 contre 0,88 à 1, en synthétique)
  };

  const MOTIFS = {
    modele: "Le modèle juge ce trou à risque",
    hors_domaine: "Écart extrême à la référence",
    reference: "Premier article : référence insuffisante",
    interrompu: "Cycle interrompu ou refusé par la perceuse",
    audit: "Contrôle par échantillonnage",
    manuel: "Vérification demandée par l'opérateur",
  };

  // Codes d'arrêt (manuel EDU 2016, à confirmer pour le firmware V 3.2.0). Les fins
  // d'étape programmées (couple ou poussée max, détection de sortie) sont normales ; tout
  // autre bit (bouton, sécurité, casse, fin de course, code inconnu) rend le cycle anormal.
  const BITS = {
    1: "couple max atteint", 2: "limite de couple (70 A)", 4: "poussée max atteinte",
    8: "limite de poussée", 16: "sécurité poussée", 32: "sécurité couple",
    256: "arrêt d'urgence (bouton rouge)", 512: "casse d'outil",
    1024: "cycle interrompu (bouton bleu)", 2048: "détection de sortie",
    4096: "détection de sortie", 8192: "fin de course atteinte",
  };
  const BITS_NORMAUX = 1 | 4 | 2048 | 4096;

  // ------------------------------------------------------------------ outils

  const estNum = (v) => typeof v === "number" && Number.isFinite(v);
  const borne = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const nf = (v, d = 1) => (estNum(v) ? v.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: d }) : "—");

  function mediane(trie) {
    const n = trie.length;
    if (!n) return NaN;
    return n % 2 ? trie[(n - 1) / 2] : (trie[n / 2 - 1] + trie[n / 2]) / 2;
  }
  function medMad(valeurs) {
    const t = valeurs.slice().sort((a, b) => a - b);
    const med = mediane(t);
    const dev = t.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
    return { med, mad: mediane(dev), n: t.length };
  }
  function quantile(valeurs, q) {
    const t = valeurs.filter(estNum).sort((a, b) => a - b);
    if (!t.length) return NaN;
    const p = (t.length - 1) * q, i = Math.floor(p);
    return i + 1 < t.length ? t[i] + (t[i + 1] - t[i]) * (p - i) : t[i];
  }
  // Empreinte courte (FNV-1a 32 bits) pour tracer quel modèle a demandé quel verdict.
  function empreinte(obj) {
    const s = typeof obj === "string" ? obj : JSON.stringify(obj);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return h.toString(16).padStart(8, "0");
  }
  const lireNombre = (v) => {
    if (v == null || typeof v === "boolean") return null;
    if (typeof v === "number") return Number.isFinite(v) ? v : null;
    const s = String(v).trim().replaceAll(",", ".");
    if (!s || /^[-+]?(inf|nan)$/i.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };

  // ------------------------------------------------------------------ recette et outil

  // Réglages d'un programme lus dans la table Program d'un export (en-têtes « Step Nb »,
  // « Step On/Off », « RPM », « Feed (mm/tr) ») ou dans program_step (step_nb, step_on…).
  function etapesDuProgramme(tbl) {
    if (!tbl || !tbl.header || !tbl.rows) return [];
    const h = tbl.header.map((x) => String(x).trim().toLowerCase());
    const col = (...noms) => h.findIndex((x) => noms.includes(x));
    const iN = col("step nb", "step_nb"), iOn = col("step on/off", "step_on");
    const iR = col("rpm"), iF = col("feed (mm/tr)", "feed_mm_tr");
    if (iN < 0) return [];
    const off = (v) => v === false || /^(false|off|no|0+([.,]0+)?)$/i.test(String(v ?? "").trim());
    return tbl.rows
      .map((r) => ({ step_nb: lireNombre(r[iN]), on: iOn < 0 ? true : r[iOn], rpm: iR < 0 ? null : lireNombre(r[iR]), feed_mm_tr: iF < 0 ? null : lireNombre(r[iF]) }))
      .filter((s) => s.step_nb > 0 && !off(s.on))
      .sort((a, b) => a.step_nb - b.step_nb);
  }
  // Signature d'une recette : vitesse et avance de chaque étape active, dans l'ordre.
  // Identique qu'elle vienne de la base (program_step) ou d'un fichier (table Program).
  function signature(etapes) {
    const list = (etapes || []).filter((s) => s && s.step_on !== false);
    if (!list.length) return null;
    const f = (v, d) => (estNum(Number(v)) && v !== null && v !== "" ? String(Math.round(Number(v) * 10 ** d) / 10 ** d) : "—");
    return list.map((s) => f(s.rpm, 0) + "/" + f(s.feed_mm_tr, 4)).join(" → ");
  }

  // Essai lu dans le chemin d'un export : même règle que essai_lire_chemin (migration
  // essai_outil). Le dossier retenu est le plus proche du fichier dont le nom commence par
  // « DT » suivi de chiffres : « DT00012 - acme foret Ø8.5 ».
  function essaiDuChemin(chemin) {
    const parts = String(chemin || "").normalize("NFC").split(/[\\/]/);
    for (let i = parts.length - 2; i >= 0; i--) {
      const m = /^\s*DT\s*(\d+)\s*[-–—_:]*\s*(.*)$/i.exec(parts[i]);
      if (!m) continue;
      const reste0 = m[2];
      const dm = /[ØøΦφ⌀]\s*(\d+(?:[.,]\d+)?)/.exec(reste0);
      const reste = reste0.replace(/[ØøΦφ⌀]\s*\d+(?:[.,]\d+)?\s*(mm\b)?/gi, " ").replace(/\s+/g, " ").trim();
      const mot = reste.split(" ")[0] || "";
      const sansAccent = mot.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
      return {
        code: "DT" + m[1],
        libelle: parts[i].trim(),
        fournisseur: sansAccent || null,
        designation: reste.slice(mot.length).trim() || null,
        diametre_mm: dm ? Number(dm[1].replace(",", ".")) : null,
      };
    }
    return null;
  }

  // ------------------------------------------------------------------ mesures d'un trou

  function etapesDe(row) {
    const set = new Set();
    for (const k of Object.keys(row)) {
      const m = /^e(\d+)_/.exec(k);
      if (m) set.add(Number(m[1]));
    }
    return [...set].sort((a, b) => a - b);
  }
  function bitsAnormaux(code) {
    const c = lireNombre(code);
    if (c == null || c <= 0) return [];
    const out = [];
    for (let b = 0; b < 31; b++) {
      const v = 2 ** b;
      if (Math.floor(c / v) % 2 === 1 && !(BITS_NORMAUX & v)) out.push(v);
    }
    return out;
  }
  const libelleBit = (b) => BITS[b] || "code " + b + " (inconnu)";
  // Cycle interrompu ou refusé : la machine l'a jugé non conforme, ou une étape s'est
  // terminée sur un bit anormal. Il demande une vérification par règle, pas par le modèle.
  function interrompu(row) {
    const codes = [];
    for (const n of etapesDe(row)) {
      const c = row["e" + n + "_stop_code"], b = bitsAnormaux(c);
      if (b.length) codes.push({ etape: n, code: lireNombre(c), bits: b });
    }
    const nok = row.cycle_ok === "NOK" || row.cycle_ok === false;
    return { oui: nok || codes.length > 0, nok, codes };
  }
  function mesures(row) {
    return etapesDe(row).filter((n) => n >= 1).map((n) => {
      const e = { n };
      for (const s of SIGNAUX) e[s.k] = lireNombre(row["e" + n + "_" + s.k]);
      return e;
    });
  }

  // ------------------------------------------------------------------ référence et écarts

  function referenceDe(passe) {
    const ref = {};
    for (const [cle, vals] of passe) if (vals.length) ref[cle] = medMad(vals);
    return ref;
  }
  function ajouterAuPasse(passe, mes) {
    for (const e of mes) for (const s of SIGNAUX) {
      if (e[s.k] == null) continue;
      const cle = e.n + "|" + s.k;
      if (!passe.has(cle)) passe.set(cle, []);
      passe.get(cle).push(e[s.k]);
    }
  }
  function caracteristiques(mes, ref) {
    const detail = [];
    for (const e of mes) for (const s of SIGNAUX) {
      const x = e[s.k], r = ref[e.n + "|" + s.k];
      if (x == null || !r || !estNum(r.med)) continue;
      const echelle = Math.max(1.4826 * r.mad, s.plancher, 0.05 * Math.abs(r.med));
      detail.push({ etape: e.n, k: s.k, x, med: r.med, z: borne((x - r.med) / echelle, -50, 50) });
    }
    const x = [];
    for (const s of SIGNAUX) {
      const zs = detail.filter((d) => d.k === s.k).map((d) => d.z);
      x.push(zs.length ? Math.max(0, ...zs) : 0, zs.length ? Math.min(0, ...zs) : 0);
    }
    x.push(detail.length ? Math.sqrt(detail.reduce((a, d) => a + d.z * d.z, 0) / detail.length) : 0);
    const maxAbs = detail.reduce((m, d) => Math.max(m, Math.abs(d.z)), 0);
    return { x, detail, maxAbs, extreme: detail.reduce((m, d) => Math.max(m, risque(d)), 0) };
  }
  // Écart qui compte pour la règle hors_domaine : un dépassement (plus de charge, couche plus
  // épaisse, cycle plus long), ou une géométrie trop courte (couche plus mince). Moins de
  // charge que d'habitude n'est pas un risque pour le trou : c'est souvent un foret neuf.
  const GEOMETRIE = new Set(["distance_m2", "duree_s"]);
  const risque = (d) => (d.z > 0 ? d.z : GEOMETRIE.has(d.k) ? -d.z : 0);

  // Prépare tous les trous d'un historique : recette, outil, interruption, référence
  // causale (trous antérieurs du même couple recette × outil, menés à leur terme) et écarts.
  // ctx : { signature(row) → texte|null, outil(row) → texte|null }.
  function preparer(rows, ctx) {
    const items = rows.map((row) => {
      const sig = ctx.signature(row) || "étapes : " + (row.nb_etapes ?? "?");
      const outil = ctx.outil(row) || "outil inconnu";
      return {
        row, key: row.key, sig, outil, groupeRef: sig + " · " + outil,
        groupeCV: row.essai || sig + " · " + (row.head_uid || outil),
        t: String(row.started_at || ""), interrompu: interrompu(row), mes: mesures(row),
      };
    });
    const groupes = new Map();
    items.forEach((it, i) => { if (!groupes.has(it.groupeRef)) groupes.set(it.groupeRef, []); groupes.get(it.groupeRef).push(i); });
    for (const idx of groupes.values()) {
      idx.sort((a, b) => (items[a].t < items[b].t ? -1 : items[a].t > items[b].t ? 1 : a - b));
      const passe = new Map();
      let nRef = 0;
      for (const i of idx) {
        const it = items[i];
        it.nRef = nRef;
        Object.assign(it, caracteristiques(it.mes, referenceDe(passe)));
        if (!it.interrompu.oui) { ajouterAuPasse(passe, it.mes); nRef++; }
      }
    }
    return items;
  }
  // Un trou nouveau (fichier de la perceuse, ou cycle rejoué) face à l'historique : seuls
  // les trous du même couple recette × outil, antérieurs et menés à leur terme, comptent.
  function evaluerTrou(row, historique, ctx) {
    const [it] = preparer([row], ctx);
    const t = it.t, passe = new Map();
    let nRef = 0;
    for (const h of historique) {
      if (h.key === row.key) continue;
      if ((ctx.signature(h) || "étapes : " + (h.nb_etapes ?? "?")) !== it.sig) continue;
      if ((ctx.outil(h) || "outil inconnu") !== it.outil) continue;
      if (t && String(h.started_at || "") >= t) continue;
      if (interrompu(h).oui) continue;
      ajouterAuPasse(passe, mesures(h));
      nRef++;
    }
    it.nRef = nRef;
    Object.assign(it, caracteristiques(it.mes, referenceDe(passe)));
    return it;
  }

  // ------------------------------------------------------------------ modèles

  // v0 : le plus grand dépassement, en écarts types, toutes couches et tous signaux confondus.
  // Un défaut ajoute de la charge (copeaux bourrés, outil usé, couche plus épaisse) : c'est
  // le dépassement qui compte ; un écart extrême dans l'autre sens est rattrapé par la règle
  // hors_domaine. Sur les données synthétiques, il fait mieux que l'écart absolu ou la
  // moyenne quadratique (F1 0,65 contre 0,41 et 0,29 pour 3 % d'alertes).
  function scoreEcart(x) {
    let m = 0;
    for (let j = 0; j < 12; j += 2) if (x[j] > m) m = x[j];
    return m;
  }
  const sigmoide = (z) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));

  function resoudre(A, b) {
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) continue;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) {
        if (r === c) continue;
        const f = M[r][c] / M[c][c];
        if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
      }
    }
    return M.map((r, i) => (Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]));
  }
  // Régression logistique, pénalité L2 (hors constante), par la méthode de Newton.
  // Les variables sont centrées-réduites sur les données d'entraînement.
  function entrainer(X, y, { l2 = PARAMS.l2 } = {}) {
    const n = X.length, d = X[0].length;
    const mu = Array(d).fill(0), sd = Array(d).fill(0);
    for (const x of X) x.forEach((v, j) => (mu[j] += v / n));
    for (const x of X) x.forEach((v, j) => (sd[j] += (v - mu[j]) ** 2 / n));
    for (let j = 0; j < d; j++) sd[j] = Math.sqrt(sd[j]) > 1e-9 ? Math.sqrt(sd[j]) : 1;
    const Z = X.map((x) => [1, ...x.map((v, j) => (v - mu[j]) / sd[j])]);
    let beta = Array(d + 1).fill(0);
    const pos = y.reduce((a, v) => a + v, 0);
    beta[0] = Math.log((pos + 0.5) / (n - pos + 0.5));
    for (let it = 0; it < 60; it++) {
      const g = Array(d + 1).fill(0), H = Array.from({ length: d + 1 }, () => Array(d + 1).fill(0));
      for (let i = 0; i < n; i++) {
        const z = Z[i], p = sigmoide(z.reduce((a, v, j) => a + v * beta[j], 0)), w = p * (1 - p);
        for (let j = 0; j <= d; j++) {
          g[j] += (p - y[i]) * z[j];
          for (let k = j; k <= d; k++) H[j][k] += w * z[j] * z[k];
        }
      }
      for (let j = 0; j <= d; j++) {
        for (let k = 0; k < j; k++) H[j][k] = H[k][j];
        const pen = j === 0 ? 1e-6 : l2;
        g[j] += pen * beta[j];
        H[j][j] += pen;
      }
      const delta = resoudre(H, g);
      beta = beta.map((v, j) => v - delta[j]);
      if (Math.max(...delta.map(Math.abs)) < 1e-9) break;
    }
    return { type: "logistique", mu, sd, beta, l2, noms: NOMS_CARAC.slice(0, d) };
  }
  function predire(m, x) {
    let z = m.beta[0];
    for (let j = 0; j < x.length; j++) z += m.beta[j + 1] * (x[j] - m.mu[j]) / m.sd[j];
    return sigmoide(z);
  }
  function scorer(modele, x) {
    return modele.type === "logistique" ? predire(modele, x) : scoreEcart(x);
  }

  // Étiquette d'un trou pour l'apprentissage : le dernier verdict d'un opérateur, sinon la
  // vérité terrain jointe (données synthétiques : colonne anomaly). null : inconnu.
  function etiquette(row, verdict) {
    if (verdict === "non_conforme" || verdict === "escalade") return 1;
    if (verdict === "conforme") return 0;
    const a = row && row.anomaly;
    if (a == null || a === "") return null;
    return String(a).trim().toLowerCase() === "aucune" ? 0 : 1;
  }

  // Validation croisée en laissant de côté un groupe entier (un essai, ou à défaut une
  // recette × tête) : le modèle ne voit jamais l'essai qu'il juge. Les scores hors pli sont
  // regroupés pour les métriques. Un pli dont l'entraînement n'a pas au moins deux trous de
  // chaque classe est dégénéré : il prédit le taux de base (aucune alerte), honnêtement.
  function validationCroisee(items, y, { l2 = PARAMS.l2 } = {}) {
    const oof = new Array(items.length).fill(NaN);
    const groupes = [...new Set(items.map((it, i) => (y[i] == null ? null : it.groupeCV)).filter((g) => g != null))];
    const plis = [];
    for (const g of groupes) {
      const tr = [], te = [];
      items.forEach((it, i) => { if (y[i] == null) return; (it.groupeCV === g ? te : tr).push(i); });
      const npos = tr.reduce((a, i) => a + y[i], 0);
      let m = null;
      if (npos >= 2 && tr.length - npos >= 2) m = entrainer(tr.map((i) => items[i].x), tr.map((i) => y[i]), { l2 });
      const base = tr.length ? npos / tr.length : 0;
      for (const i of te) oof[i] = m ? predire(m, items[i].x) : base;
      plis.push({ groupe: g, n: te.length, npos: te.reduce((a, i) => a + y[i], 0), degenere: !m, modele: m });
    }
    return { oof, plis };
  }

  // ------------------------------------------------------------------ métriques

  function wilson(k, n, z = 1.96) {
    if (!n) return [NaN, NaN];
    const p = k / n, d = 1 + (z * z) / n;
    const c = (p + (z * z) / (2 * n)) / d, e = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
    return [Math.max(0, c - e), Math.min(1, c + e)];
  }
  function auc(scores, y) {
    const pts = [];
    scores.forEach((s, i) => { if (y[i] != null && estNum(s)) pts.push([s, y[i]]); });
    const npos = pts.filter((p) => p[1] === 1).length, nneg = pts.length - npos;
    if (!npos || !nneg) return NaN;
    pts.sort((a, b) => a[0] - b[0]);
    let rang = 0, somme = 0;
    for (let i = 0; i < pts.length;) {
      let j = i;
      while (j < pts.length && pts[j][0] === pts[i][0]) j++;
      const r = (rang + 1 + rang + (j - i)) / 2;
      for (let k = i; k < j; k++) if (pts[k][1] === 1) somme += r;
      rang += j - i; i = j;
    }
    return (somme - (npos * (npos + 1)) / 2) / (npos * nneg);
  }
  function courbeROC(scores, y) {
    const pts = [];
    scores.forEach((s, i) => { if (y[i] != null && estNum(s)) pts.push([s, y[i]]); });
    const npos = pts.filter((p) => p[1] === 1).length, nneg = pts.length - npos;
    pts.sort((a, b) => b[0] - a[0]);
    const fpr = [0], tpr = [0];
    let tp = 0, fp = 0;
    for (let i = 0; i < pts.length;) {
      let j = i;
      while (j < pts.length && pts[j][0] === pts[i][0]) { pts[j][1] ? tp++ : fp++; j++; }
      fpr.push(nneg ? fp / nneg : 0); tpr.push(npos ? tp / npos : 0); i = j;
    }
    return { fpr, tpr, auc: auc(scores, y) };
  }
  // Une alerte = score strictement au-dessus du seuil.
  function metriques(scores, y, seuil, couts = COUTS) {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    scores.forEach((s, i) => {
      if (y[i] == null || !estNum(s)) return;
      const a = s > seuil;
      if (y[i] === 1) a ? tp++ : fn++; else a ? fp++ : tn++;
    });
    const n = tp + fp + fn + tn, k = n ? 1000 / n : NaN;
    const precision = tp + fp ? tp / (tp + fp) : NaN, rappel = tp + fn ? tp / (tp + fn) : NaN;
    const f1 = estNum(precision) && estNum(rappel) && precision + rappel ? (2 * precision * rappel) / (precision + rappel) : NaN;
    const icFa = fp ? wilson(fp, n).map((v) => v * 1000) : [0, n ? 3000 / n : NaN];   // règle de trois si aucune
    const cout = k * ((tp + fp) * couts.controle + tp * couts.poste + fn * couts.aval);
    const sans = k * (tp + fn) * couts.aval;
    return {
      seuil, n, tp, fp, fn, tn, precision, rappel, f1,
      icPrecision: wilson(tp, tp + fp), icRappel: wilson(tp, tp + fn),
      fa1000: k * fp, icFa1000: icFa, alertes1000: k * (tp + fp),
      cout1000: cout, sansModele1000: sans, gain1000: sans - cout,
    };
  }
  // Seuil qui minimise le coût attendu pour 1 000 trous, sous un plafond de fausses alertes.
  function seuilOptimal(scores, y, { couts = COUTS, faMax = PARAMS.faMax } = {}) {
    const cand = [...new Set(scores.filter((s, i) => estNum(s) && y[i] != null))].sort((a, b) => a - b);
    if (!cand.length) return null;
    const essais = [cand[0] - 1e-9, ...cand];
    let best = null;
    for (const t of essais) {
      const m = metriques(scores, y, t, couts);
      if (!(m.fa1000 <= faMax)) continue;
      if (!best || m.cout1000 < best.cout1000 - 1e-9 || (Math.abs(m.cout1000 - best.cout1000) <= 1e-9 && t > best.seuil)) best = m;
    }
    return best || metriques(scores, y, cand[cand.length - 1], couts);
  }
  const seuilParBudget = (scores, part = PARAMS.partAlertes) => quantile(scores, 1 - part);

  // ------------------------------------------------------------------ construire un modèle

  function finaliser(m) {
    const { sha, ...corps } = m;
    return { ...corps, sha: empreinte(corps) };
  }
  // v0 : score d'écart, seuil fixé par un budget d'alertes sur les trous jugeables de l'historique.
  function modeleEcart(items, opts = {}) {
    const p = { ...PARAMS, ...opts };
    const jugeables = items.filter((it) => !it.interrompu.oui && it.nRef >= p.minN);
    const scores = jugeables.map((it) => scoreEcart(it.x));
    return finaliser({
      version: "v0-ecart", type: "ecart", cree_le: new Date().toISOString(),
      seuil: seuilParBudget(scores, p.partAlertes), partAlertes: p.partAlertes,
      minN: p.minN, zHorsDomaine: p.zHorsDomaine, tauxAudit: p.tauxAudit,
      nHistorique: items.length, nJugeables: jugeables.length,
    });
  }
  // v1 : régression logistique sur les trous étiquetés menés à leur terme, seuil issu de la
  // validation croisée (scores hors pli).
  function modeleLogistique(items, y, opts = {}) {
    const p = { ...PARAMS, ...opts };
    const idx = items.map((it, i) => i).filter((i) => y[i] != null && !items[i].interrompu.oui && items[i].nRef >= p.minN);
    const its = idx.map((i) => items[i]), ys = idx.map((i) => y[i]);
    const npos = ys.reduce((a, v) => a + v, 0);
    if (npos < 2 || ys.length - npos < 2) return { erreur: "Il faut au moins 2 trous étiquetés à risque et 2 sans risque parmi les trous menés à leur terme (" + npos + " à risque sur " + ys.length + ")." };
    const cv = validationCroisee(its, ys, { l2: p.l2 });
    const choix = seuilOptimal(cv.oof, ys, { couts: p.couts || COUTS, faMax: p.faMax });
    const m = entrainer(its.map((it) => it.x), ys, { l2: p.l2 });
    const modele = finaliser({
      version: "v1-logistique", ...m, cree_le: new Date().toISOString(),
      seuil: choix ? choix.seuil : 0.5, faMax: p.faMax,
      minN: p.minN, zHorsDomaine: p.zHorsDomaine, tauxAudit: p.tauxAudit,
      nEntrainement: ys.length, nPositifs: npos,
      plis: cv.plis.map((f) => ({ groupe: f.groupe, n: f.n, npos: f.npos, degenere: f.degenere, modele: f.modele })),
    });
    return { modele, cv, choix, items: its, y: ys };
  }
  // Le modèle d'un pli qui n'a pas vu le groupe de ce trou (rejeu honnête d'un cycle connu).
  function modelePourGroupe(modele, groupe) {
    if (modele.type !== "logistique" || !modele.plis) return modele;
    const pli = modele.plis.find((f) => f.groupe === groupe);
    return pli && pli.modele ? { ...modele, ...pli.modele, pli: groupe } : modele;
  }

  // ------------------------------------------------------------------ décision et explication

  function expliquer(detail, k = 3) {
    const nom = Object.fromEntries(SIGNAUX.map((s) => [s.k, s]));
    // les écarts à risque d'abord (dépassements, géométrie trop courte), puis les autres
    return (detail || [])
      .filter((d) => Math.abs(d.z) >= 2)
      .sort((a, b) => risque(b) - risque(a) || Math.abs(b.z) - Math.abs(a.z))
      .slice(0, k)
      .map((d) => {
        const s = nom[d.k];
        return "Couche " + d.etape + " · " + s.nom + " " + (d.z > 0 ? "+" : "−") + nf(Math.abs(d.z), 1) +
          " écarts types (" + nf(d.x, s.dec) + " " + s.unite + " contre " + nf(d.med, s.dec) + " " + s.unite + " d'habitude)";
      });
  }
  function raisonsArret(it) {
    const r = it.interrompu.codes.map((c) => "Couche " + c.etape + " · " + c.bits.map(libelleBit).join(", ") + " (code " + c.code + ")");
    if (!r.length && it.interrompu.nok) r.push("La perceuse a jugé le cycle non conforme (Cycle OK = faux)");
    return r;
  }
  // Faut-il demander une vérification humaine ? Le modèle ne déclare jamais un trou conforme.
  function decider(modele, it, { aleatoire = Math.random } = {}) {
    const m = modele.type === "logistique" && it.groupeCV ? modelePourGroupe(modele, it.groupeCV) : modele;
    const base = { seuil: m.seuil, modele: m.version, modele_sha: modele.sha, pli: m.pli || null };
    if (it.interrompu.oui) return { ...base, demande: true, alerte: true, motif: "interrompu", p: null, raisons: raisonsArret(it) };
    if (it.nRef < m.minN) {
      return { ...base, demande: true, alerte: true, motif: "reference", p: null,
        raisons: ["Seulement " + it.nRef + " trou" + (it.nRef > 1 ? "s" : "") + " antérieur" + (it.nRef > 1 ? "s" : "") +
          " pour cette recette avec cet outil (" + m.minN + " requis) : premier article, vérification systématique"] };
    }
    const p = scorer(m, it.x), raisons = expliquer(it.detail, 3);
    if (it.extreme > m.zHorsDomaine) return { ...base, demande: true, alerte: true, motif: "hors_domaine", p, raisons };
    if (p > m.seuil) return { ...base, demande: true, alerte: true, motif: "modele", p, raisons };
    if (aleatoire() < m.tauxAudit) {
      return { ...base, demande: true, alerte: false, motif: "audit", p,
        raisons: ["Aucune alerte · trou tiré au hasard pour le contrôle par échantillonnage (" + nf(m.tauxAudit * 100, 1) + " % des trous)"] };
    }
    return { ...base, demande: false, alerte: false, motif: null, p, raisons };
  }

  return {
    SIGNAUX, NOMS_CARAC, COUTS, PARAMS, MOTIFS, BITS,
    mediane, medMad, quantile, empreinte, lireNombre, wilson, auc, courbeROC,
    etapesDuProgramme, signature, essaiDuChemin, etapesDe, bitsAnormaux, libelleBit, interrompu, mesures,
    caracteristiques, preparer, evaluerTrou, scoreEcart, entrainer, predire, scorer, etiquette,
    validationCroisee, metriques, seuilOptimal, seuilParBudget, modeleEcart, modeleLogistique,
    modelePourGroupe, expliquer, decider,
  };
});
