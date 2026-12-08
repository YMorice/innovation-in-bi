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
//   * au lancement, score statistique (plus grand dépassement), seuil fixé par un budget
//     d'alertes. Le ML sert à durer : réentraînement tous les 50 trous, challengers (Isolation
//     Forest, ML sans étiquettes ; régression logistique apprise sur les verdicts ou la vérité
//     terrain des synthétiques) qui ne remplacent le champion que s'ils font mieux sur les
//     trous récents, et témoin de dérive (voir « cycle de vie du modèle ») ;
//   * le modèle ne déclare jamais un trou conforme : il dit seulement s'il faut le faire
//     vérifier, et pourquoi ;
//   * il ne juge que les trous que la perceuse a laissés passer (Cycle OK, aucun arrêt) :
//     « Cycle OK » dit que le programme a été exécuté, pas que le trou est bon. Un cycle
//     signalé par la perceuse, ou un trou sans référence, ne déclenche pas d'alerte ;
//   * référence : celle de la recette avec cet outil dès 10 trous antérieurs, sinon celle de
//     la recette tous outils confondus, en attendant.
//
// Ne sont jamais des entrées du modèle : les codes d'arrêt (ils disent si le cycle est
// signalé), le diamètre, la vitesse et l'avance (ils désigneraient l'essai).

(function (racine, fabrique) {
  if (typeof module === "object" && module.exports) module.exports = fabrique();
  else racine.Modele = fabrique();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // ------------------------------------------------------------------ constantes

  // Signaux par étape (une étape ≈ une couche de l'empilage). plancher : écart type minimal,
  // dans l'unité du signal (quantification des courants, bruit des durées).
  const SIGNAUX = [
    { k: "couple_moy_a", nom: "mean torque", unite: "A", dec: 2, plancher: 0.1 },
    { k: "poussee_moy_a", nom: "mean thrust", unite: "A", dec: 3, plancher: 0.03 },
    { k: "couple_max_a", nom: "max torque", unite: "A", dec: 2, plancher: 0.15 },
    { k: "m2_max_a", nom: "max thrust", unite: "A", dec: 3, plancher: 0.05 },
    { k: "distance_m2", nom: "drilled thickness", unite: "mm", dec: 2, plancher: 0.1 },
    { k: "duree_s", nom: "duration", unite: "s", dec: 1, plancher: 0.3 },
  ];
  const NOMS_CARAC = SIGNAUX.flatMap((s) => ["+" + s.k, "-" + s.k]).concat(["rms"]);

  // Coûts des rapports du groupe (reports/, « Perçage aéronautique KPIs et coûts ») :
  // contrôle de 5 min déclenché par une alerte ≈ 4 € ; trou raté repris au poste ≈ 167 € ;
  // trou raté découvert en aval 500 à 1 700 € (×3 à ×10), ×5 retenu ici.
  const COUTS = { controle: 4, poste: 167, aval: 835 };

  const PARAMS = {
    minN: 10,            // trous antérieurs requis pour juger (en deçà : premier article)
    zHorsDomaine: 6,     // écart extrême : vérification quel que soit le modèle
    tolEpaisseur: 1,     // mm : épaisseur totale percée (somme des couches) trop loin de l'habitude…
    kEpaisseur: 3,       // … et au-delà de 3 écarts types robustes des totaux antérieurs
    tauxAudit: 0.02,     // part des trous sans alerte tirés au hasard pour vérification
    partAlertes: 0.03,   // v0 : budget d'alertes (≈ 34 fausses alertes pour 1 000 trous, seuil de rentabilité des rapports)
    faMax: 34,           // v1 : plafond de fausses alertes pour 1 000 trous
    graine: 1,           // Isolation Forest : tirages reproductibles
    reentrainement: 50,  // cycle de vie : réentraîner tous les 50 trous
    trousRecents: 300,   // duel champion / challenger sur les 300 trous les plus récents
    minDefautsDuel: 5,   // défauts étiquetés requis parmi eux pour arbitrer
    fenetreDerive: 100,  // dérive : part d'alertes sur les 100 derniers trous jugés…
    facteurDerive: 2,    // … au-delà du double du budget
    l2: 10,              // pénalité forte : peu de trous à risque (AUC hors pli 0,89 contre 0,88 à 1, en synthétique)
    trousUsure: 15,      // usure : vitesse mesurée sur les 15 premiers trous de chaque foret…
    facteurUsure: 2,     // … alerte s'il s'use plus de 2 fois plus vite que les forets testés avant lui…
    minForetsUsure: 3,   // … dès que 3 forets au moins ont été mesurés avant lui
  };
  const RPM_TITANE = 1000;   // matériau d'une couche : titane sous 1 000 tr/min (migration matiere_couche)

  // Le poste cherche les trous mal faits que la perceuse laisse passer. Un cycle qu'elle a
  // signalé (arrêt, Cycle OK faux) est déjà connu de l'opérateur : il est noté, sans alerte.
  // Un trou sans référence n'est pas jugé, sans alerte non plus : le contrôle de la gamme s'applique.
  const MOTIFS = {
    modele: "The model rates this hole at risk",
    hors_domaine: "Extreme deviation from the reference",
    epaisseur: "Unusual drilled thickness",
    serie: "Same deviation as the previous hole: series already flagged",
    usure: "Fast-wearing drill bit",
    reference: "No reference yet: hole not assessed",
    interrompu: "Cycle flagged by the drill",
    audit: "Random sampling inspection",
    manuel: "Check requested by Quality",
  };
  // Motifs qui ne sont pas des alertes du poste (aucune vérification demandée). Un trou d'une
  // série est jugé, mais l'alerte est partie au premier trou de la série.
  const MOTIFS_SANS_ALERTE = ["interrompu", "reference", "serie"];
  const NON_JUGES = ["interrompu", "reference"];

  // Codes d'arrêt : note SETI-TEC « EVO - Stop Codes » Rev 4 (firmware V3.2.0). Les bits
  // s'additionnent. Fins d'étape normales : transitions programmées (couple ou poussée max,
  // chute de couple ou de poussée en sortie de couche, course, délai) et retraits prévus.
  // Les autres bits arrêtent la machine (STOP, retrait d'urgence) : le cycle est signalé.
  const BITS = {
    1: "max torque reached", 2: "machine torque limit (70 A)", 4: "max thrust reached",
    8: "thrust limit (end stop)", 16: "thrust safety", 32: "torque safety",
    64: "step stroke reached", 128: "Stop button", 256: "cycle stop (overheating, Stop or emergency stop)",
    512: "tool breakage", 1024: "abort (blue button)", 2048: "torque drop (layer exit)",
    4096: "thrust drop (layer exit)", 8192: "max stroke reached",
    16384: "no material (torque)", 32768: "no material (thrust)",
    65536: "feed motor short circuit", 131072: "spindle motor short circuit",
    262144: "controller max power", 524288: "step timeout",
    1048576: "drive overheating (80 °C)", 2097152: "tool overheating (65 °C)",
    4194304: "spindle motor overload", 8388608: "feed motor overload",
    16777216: "locking sensor fault", 33554432: "air pressure out of range",
    67108864: "insufficient vacuum",
  };
  const BITS_NORMAUX = 1 | 4 | 8 | 64 | 2048 | 4096 | 8192 | 524288;

  // ------------------------------------------------------------------ outils

  const estNum = (v) => typeof v === "number" && Number.isFinite(v);
  const borne = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const nf = (v, d = 1) => (estNum(v) ? v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: d }) : "—");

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

  // Matériau d'une étape : colonne matiere de program_step (migration matiere_couche), sinon
  // la même règle depuis la vitesse. La colonne Material de la perceuse vaut 0 partout.
  function matiereEtape(s) {
    if (s && (s.matiere === "titane" || s.matiere === "composite")) return s.matiere;
    const r = lireNombre(s && s.rpm);
    return r == null ? null : r < RPM_TITANE ? "titane" : "composite";
  }
  // Couches de titane d'un programme (étapes de program_step ou de la table Program) : numéros
  // d'étape et réglage (vitesse/avance de chacune), ou null s'il n'y en a pas.
  function titaneDuProgramme(etapes) {
    const ti = (etapes || [])
      .filter((s) => s && s.step_on !== false && s.on !== false && lireNombre(s.step_nb) > 0 && matiereEtape(s) === "titane")
      .sort((a, b) => lireNombre(a.step_nb) - lireNombre(b.step_nb));
    if (!ti.length) return null;
    return { etapes: ti.map((s) => lireNombre(s.step_nb)), reglage: ti.map((s) => lireNombre(s.rpm) + "/" + lireNombre(s.feed_mm_tr)).join(" · ") };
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
  const libelleBit = (b) => BITS[b] || "code " + b + " (unknown)";
  // Cycle signalé par la perceuse : Cycle OK faux, ou une étape terminée sur un arrêt (bit
  // anormal). L'opérateur le sait déjà : il est noté, sans alerte, et exclu des références.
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
    const t = epaisseurTotale(mes);
    if (t != null) { if (!passe.has(TOTAL)) passe.set(TOTAL, []); passe.get(TOTAL).push(t); }
  }
  // Épaisseur totale percée : somme des couches, si toutes sont mesurées.
  const TOTAL = "total|distance_m2";
  const epaisseurTotale = (mes) => (mes.length && mes.every((e) => e.distance_m2 != null) ? mes.reduce((s, e) => s + e.distance_m2, 0) : null);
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
    const tx = epaisseurTotale(mes), tr = ref[TOTAL];
    const total = tx != null && tr && estNum(tr.med) ? { x: tx, med: tr.med, mad: tr.mad } : null;
    return { x, detail, maxAbs, total, extreme: detail.reduce((m, d) => Math.max(m, risque(d)), 0) };
  }
  // Écart qui compte pour la règle hors_domaine : un dépassement (plus de charge, couche plus
  // épaisse, cycle plus long), ou une géométrie trop courte (couche plus mince). Moins de
  // charge que d'habitude n'est pas un risque pour le trou : c'est souvent un foret neuf.
  const GEOMETRIE = new Set(["distance_m2", "duree_s"]);
  const risque = (d) => (d.z > 0 ? d.z : GEOMETRIE.has(d.k) ? -d.z : 0);

  // Prépare tous les trous d'un historique : recette, outil, interruption, référence
  // causale (trous antérieurs du même couple recette × outil, menés à leur terme) et écarts.
  // ctx : { signature(row) → texte|null, outil(row) → texte|null }.
  // ctx.titane(row) → couches de titane de la recette (titaneDuProgramme), facultatif : sans
  // lui, pas de suivi d'usure des forets.
  function preparer(rows, ctx) {
    const items = rows.map((row) => {
      const sig = ctx.signature(row) || "steps: " + (row.nb_etapes ?? "?");
      const outil = ctx.outil(row) || "unknown tool";
      return {
        row, key: row.key, sig, outil, groupeRef: sig + " · " + outil,
        groupeCV: row.essai || sig + " · " + (row.head_uid || outil),
        t: String(row.started_at || ""), interrompu: interrompu(row), mes: mesures(row),
      };
    });
    comparerAuPasse(items, (it) => it.groupeRef, (it, r) => Object.assign(it, r));
    // référence de secours : la recette, tous outils confondus (moins précise : chaque outil
    // a son niveau d'effort), utilisée tant que l'outil n'a pas assez de trous antérieurs
    comparerAuPasse(items, (it) => it.sig, (it, r) => { it.secours = r; });
    // usure : l'alerte d'un foret qui s'use vite part sur un seul trou, celui où elle est connue
    if (ctx.titane) {
      const parCle = new Map(items.map((it) => [it.key, it]));
      for (const f of usureForets(rows, ctx)) if (f.alerte && f.cleAlerte && parCle.has(f.cleAlerte)) parCle.get(f.cleAlerte).usure = f;
    }
    return items;
  }
  // Dans chaque groupe, les trous dans l'ordre du temps, comparés aux trous antérieurs du
  // groupe menés à leur terme : ecrire(it, { nRef, x, detail, maxAbs, extreme }).
  function comparerAuPasse(items, cle, ecrire) {
    const groupes = new Map();
    items.forEach((it, i) => { const k = cle(it); if (!groupes.has(k)) groupes.set(k, []); groupes.get(k).push(i); });
    for (const idx of groupes.values()) {
      idx.sort((a, b) => (items[a].t < items[b].t ? -1 : items[a].t > items[b].t ? 1 : a - b));
      const passe = new Map();
      let nRef = 0, precedent = null;
      for (const i of idx) {
        const it = items[i];
        // precedent : le dernier trou mené à son terme du groupe, pour reconnaître une série
        ecrire(it, { nRef, precedent, ...caracteristiques(it.mes, referenceDe(passe)) });
        if (!it.interrompu.oui) { ajouterAuPasse(passe, it.mes); nRef++; precedent = it; }
      }
    }
  }
  // Un trou nouveau (fichier de la perceuse, ou cycle rejoué) face à l'historique : seuls
  // les trous de la même recette, antérieurs et menés à leur terme, comptent ; ceux du même
  // outil font la référence, tous ceux de la recette la référence de secours.
  // Le trou précédent (dernier mené à son terme, même outil, et même recette tous outils pour
  // la référence de secours) est évalué lui aussi, un seul niveau, pour reconnaître une série.
  function evaluerTrou(row, historique, ctx, { avecPrecedent = true } = {}) {
    const [it] = preparer([row], ctx);
    const t = it.t, passe = new Map(), passeRecette = new Map();
    let nRef = 0, nRecette = 0, prOutil = null, prRecette = null;
    const plusRecent = (a, h) => (!a || String(h.started_at || "") > String(a.started_at || "") ? h : a);
    for (const h of historique) {
      if (h.key === row.key) continue;
      if ((ctx.signature(h) || "steps: " + (h.nb_etapes ?? "?")) !== it.sig) continue;
      if (t && String(h.started_at || "") >= t) continue;
      if (interrompu(h).oui) continue;
      const mes = mesures(h);
      ajouterAuPasse(passeRecette, mes);
      nRecette++;
      prRecette = plusRecent(prRecette, h);
      if ((ctx.outil(h) || "unknown tool") !== it.outil) continue;
      ajouterAuPasse(passe, mes);
      nRef++;
      prOutil = plusRecent(prOutil, h);
    }
    const pr = (h) => (avecPrecedent && h ? evaluerTrou(h, historique, ctx, { avecPrecedent: false }) : null);
    Object.assign(it, { nRef, precedent: pr(prOutil), ...caracteristiques(it.mes, referenceDe(passe)) });
    it.secours = { nRef: nRecette, precedent: pr(prRecette), ...caracteristiques(it.mes, referenceDe(passeRecette)) };
    return it;
  }

  // ------------------------------------------------------------------ usure des forets
  // Un foret s'use : sa poussée dans le titane monte trou après trou. Sur les 10 vrais essais
  // (2026-12-07), elle monte dès le premier trou puis plafonne ; aucun ne montre de phase où
  // l'usure s'emballe, et rien dans la poussée seule ne dit quand le foret est fini. Ce qui se
  // mesure vite, c'est la vitesse d'usure : sur les 15 premiers trous, de +25 % à +250 % de
  // poussée tous les 10 trous selon le foret. Un foret qui s'use plus de 2 fois plus vite que
  // les forets testés avant lui est signalé une fois, à la maintenance : à usure limite égale,
  // il durera d'autant moins. Les changements de recette ne cassent pas la courbe tant que le
  // réglage du titane (vitesse, avance) ne change pas : une courbe = un foret × ce réglage.

  // Poussée d'usure d'un trou : poussée moyenne de la première couche de titane, si cette
  // étape s'est terminée normalement (un arrêt coupe la mesure). Ampères du moteur d'avance.
  function pousseeTitane(row, ti) {
    if (!ti) return null;
    const n = ti.etapes[0], v = lireNombre(row["e" + n + "_poussee_moy_a"]);
    if (v == null || v <= 0.05 || bitsAnormaux(row["e" + n + "_stop_code"]).length) return null;
    return v;
  }
  // Droite de Theil-Sen : médiane des pentes entre toutes les paires de points. Un trou
  // aberrant ne la déplace pas, contrairement aux moindres carrés.
  function theilSen(xs, ys) {
    const pentes = [];
    for (let i = 0; i < xs.length; i++) for (let j = i + 1; j < xs.length; j++) if (xs[j] !== xs[i]) pentes.push((ys[j] - ys[i]) / (xs[j] - xs[i]));
    const b = mediane(pentes.sort((p, q) => p - q));
    return { a: mediane(ys.map((y, i) => y - b * xs[i]).sort((p, q) => p - q)), b };
  }
  // Courbe d'usure de chaque foret (outil × réglage du titane) et sa vitesse, mesurée sur ses
  // trousUsure premiers trous. La comparaison est causale : un foret n'est comparé qu'aux
  // forets (autres outils) dont la mesure était faite avant la sienne.
  // ctx : { outil(row), titane(row) → titaneDuProgramme(…) | null }.
  function usureForets(rows, ctx, opts = {}) {
    const p = { ...PARAMS, ...opts }, N = p.trousUsure;
    const ordre = rows.map((row, i) => ({ row, i })).sort((a, b) => {
      const ta = String(a.row.started_at || ""), tb = String(b.row.started_at || "");
      return ta < tb ? -1 : ta > tb ? 1 : a.i - b.i;
    });
    const series = new Map();
    for (const { row } of ordre) {
      const ti = ctx.titane(row), v = pousseeTitane(row, ti);
      if (v == null) continue;
      const outil = ctx.outil(row) || "unknown tool", cle = outil + " · titanium " + ti.reglage;
      if (!series.has(cle)) series.set(cle, { cle, outil, reglage: ti.reglage, points: [] });
      const s = series.get(cle);
      s.points.push({ key: row.key, t: String(row.started_at || ""), v, rang: s.points.length + 1, interrompu: interrompu(row).oui });
    }
    const forets = [...series.values()];
    for (const f of forets) {
      f.n = f.points.length;
      if (f.n < N) continue;
      const premiers = f.points.slice(0, N), { a, b } = theilSen(premiers.map((q) => q.rang), premiers.map((q) => q.v));
      Object.assign(f, { a, b, neuf: a + b, t: premiers[N - 1].t, nMesure: N });
      f.vitesse = f.neuf > 0.05 ? (10 * b) / f.neuf : null;   // part de poussée gagnée tous les 10 trous
    }
    for (const f of forets) {
      if (f.vitesse == null) continue;
      const avant = forets.filter((o) => o.outil !== f.outil && o.vitesse != null && o.t < f.t).map((o) => o.vitesse);
      f.nAvant = avant.length;
      if (avant.length < p.minForetsUsure) continue;
      f.reference = medMad(avant).med;
      f.rapport = f.reference > 0 ? f.vitesse / f.reference : null;
      f.alerte = f.rapport != null && f.rapport > p.facteurUsure;
      // l'alerte part au premier trou mené à son terme une fois la vitesse connue
      const q = f.alerte ? f.points.slice(N - 1).filter((x) => !x.interrompu)[0] : null;
      f.cleAlerte = q ? q.key : null;
    }
    return forets;
  }
  const pct = (x) => (x >= 0 ? "+" : "−") + nf(Math.abs(x) * 100, 0) + "%";
  function raisonsUsure(f) {
    return [
      "Drill bit “" + f.outil + "”: over its first " + f.nMesure + " holes, its thrust in titanium rises by " + pct(f.vitesse) +
        " every 10 holes (" + nf(f.neuf, 2) + " A at the start)",
      "That is " + nf(f.rapport, 1) + " times the median rate of the " + f.nAvant + " drill bits tested before it (" + pct(f.reference) +
        "): for the same wear limit, it will last about " + nf(f.rapport, 1) + " times less",
    ];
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

  // Isolation Forest (Liu, Ting et Zhou, 2008) : ML non supervisé, sans étiquettes. Chaque
  // arbre coupe au hasard les trous menés à leur terme ; un trou anormal s'isole en peu de
  // coupes. Score dans [0, 1] : vers 0,5 un trou ordinaire, vers 1 un trou isolé.
  // Entrées : les dépassements seulement (plus de charge, couche plus épaisse ou plus mince,
  // étape plus longue) : un foret neuf, qui force moins, n'est pas un défaut. Sur les données
  // synthétiques, avec les 13 écarts complets la forêt alertait sur les forets neufs.
  const CARAC_FORET = [0, 2, 4, 6, 8, 9, 10];   // +couple moy, +poussée moy, +couple max, +poussée max, ±épaisseur, +durée
  function hasard(graine) {
    let a = graine >>> 0;
    return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  // longueur moyenne d'un chemin qui échoue dans un arbre binaire de recherche de n points
  const cheminMoyen = (n) => (n <= 1 ? 0 : 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n);
  // arbre : une feuille est un nombre (trous restants), un nœud [variable, coupure, gauche, droite]
  function arbreIso(X, prof, max, r) {
    if (prof >= max || X.length <= 1) return X.length;
    const j = Math.floor(r() * X[0].length);
    let lo = Infinity, hi = -Infinity;
    for (const x of X) { if (x[j] < lo) lo = x[j]; if (x[j] > hi) hi = x[j]; }
    if (!(hi > lo)) return X.length;
    const s = lo + r() * (hi - lo);
    return [j, s, arbreIso(X.filter((x) => x[j] < s), prof + 1, max, r), arbreIso(X.filter((x) => x[j] >= s), prof + 1, max, r)];
  }
  function foretIso(X, { arbres = 100, psi = 256, graine = 1 } = {}) {
    const n = Math.min(psi, X.length);
    if (n < 2) return null;
    const r = hasard(graine), max = Math.ceil(Math.log2(n)), out = [];
    for (let k = 0; k < arbres; k++) {
      const idx = X.map((_, i) => i);   // tirage sans remise de n trous
      for (let i = 0; i < n; i++) { const j = i + Math.floor(r() * (idx.length - i)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
      out.push(arbreIso(idx.slice(0, n).map((i) => X[i]), 0, max, r));
    }
    return { arbres: out, n };
  }
  function scoreForet(modele, x) {
    const f = modele.foret;
    if (!f) return 0;
    const v = CARAC_FORET.map((k) => x[k]);
    let somme = 0;
    for (const t of f.arbres) {
      let noeud = t, prof = 0;
      while (Array.isArray(noeud)) { noeud = v[noeud[0]] < noeud[1] ? noeud[2] : noeud[3]; prof++; }
      somme += prof + cheminMoyen(noeud);
    }
    return 2 ** (-somme / f.arbres.length / cheminMoyen(f.n));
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
    return modele.type === "logistique" ? predire(modele, x) : modele.type === "foret" ? scoreForet(modele, x) : scoreEcart(x);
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
  // v0 : Isolation Forest apprise sur les trous jugeables de l'historique (menés à leur terme,
  // avec une référence), seuil fixé par un budget d'alertes. Graine fixe : même historique,
  // même forêt, même empreinte.
  function modeleForet(items, opts = {}) {
    const p = { ...PARAMS, ...opts };
    const jugeables = items.filter((it) => !it.interrompu.oui && it.nRef >= p.minN);
    const foret = foretIso(jugeables.map((it) => CARAC_FORET.map((k) => it.x[k])), { graine: p.graine });
    const scores = jugeables.map((it) => scoreForet({ foret }, it.x));
    return finaliser({
      version: "v0-foret", type: "foret", cree_le: new Date().toISOString(), foret,
      seuil: foret ? seuilParBudget(scores, p.partAlertes) : Infinity, partAlertes: p.partAlertes,
      minN: p.minN, zHorsDomaine: p.zHorsDomaine, tolEpaisseur: p.tolEpaisseur, tauxAudit: p.tauxAudit,
      nHistorique: items.length, nJugeables: jugeables.length, nEntrainement: jugeables.length,
    });
  }
  // Score d'écart statistique (ancien v0, gardé pour comparaison) : seuil fixé de même.
  function modeleEcart(items, opts = {}) {
    const p = { ...PARAMS, ...opts };
    const jugeables = items.filter((it) => !it.interrompu.oui && it.nRef >= p.minN);
    const scores = jugeables.map((it) => scoreEcart(it.x));
    return finaliser({
      version: "v0-ecart", type: "ecart", cree_le: new Date().toISOString(),
      seuil: seuilParBudget(scores, p.partAlertes), partAlertes: p.partAlertes,
      minN: p.minN, zHorsDomaine: p.zHorsDomaine, tolEpaisseur: p.tolEpaisseur, tauxAudit: p.tauxAudit,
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
    if (npos < 2 || ys.length - npos < 2) return { erreur: "At least 2 holes labeled at risk and 2 without risk are needed among completed holes (" + npos + " at risk out of " + ys.length + ")." };
    const cv = validationCroisee(its, ys, { l2: p.l2 });
    const choix = seuilOptimal(cv.oof, ys, { couts: p.couts || COUTS, faMax: p.faMax });
    const m = entrainer(its.map((it) => it.x), ys, { l2: p.l2 });
    const modele = finaliser({
      version: "v1-logistique", ...m, cree_le: new Date().toISOString(),
      seuil: choix ? choix.seuil : 0.5, faMax: p.faMax,
      minN: p.minN, zHorsDomaine: p.zHorsDomaine, tolEpaisseur: p.tolEpaisseur, tauxAudit: p.tauxAudit,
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

  // ------------------------------------------------------------------ cycle de vie du modèle
  // Au lancement, le poste juge avec le score statistique (le champion) : peu de données, et
  // rien ne prouve encore qu'un modèle appris ferait mieux. Tous les 50 trous, le champion est
  // réentraîné sur tout l'historique, trous alertés compris : les retirer fait baisser le
  // seuil (fixé par un budget) à chaque fois, et les alertes s'emballent (synthétique, rejeu
  // dans le temps : 39 fausses alertes contre 4). Des challengers (Isolation Forest, puis la
  // régression logistique quand il y a des étiquettes) s'entraînent en parallèle et ne
  // prennent la place du champion que s'ils font mieux sur les trous récents. Les étiquettes
  // (verdicts, ou vérité terrain des synthétiques) arbitrent ; elles ne décident d'aucun trou.
  const CONSTRUIRE = {
    ecart: (items, y, o) => modeleEcart(items, o),
    foret: (items, y, o) => modeleForet(items, o),
    logistique: (items, y, o) => { const r = modeleLogistique(items, y, o); return r.erreur ? null : r.modele; },
  };
  const NOMS_TYPE = { ecart: "statistical score", foret: "Isolation Forest", logistique: "logistic regression" };

  // Ce qu'un modèle aurait fait sur des trous étiquetés : défauts vus, fausses alertes (sans
  // tirage d'audit ; les trous signalés ou sans référence ne comptent pas).
  function bilanSur(modele, items, y) {
    const b = { vus: 0, defauts: 0, fausses: 0, sains: 0 };
    items.forEach((it, i) => {
      if (y[i] == null || it.interrompu.oui) return;
      const d = decider(modele, it, { aleatoire: () => 1 });
      if (d.motif === "reference") return;
      if (y[i] === 1) { b.defauts++; if (d.alerte) b.vus++; } else { b.sains++; if (d.alerte) b.fausses++; }
    });
    return b;
  }
  // Le challenger gagne s'il voit au moins autant de défauts avec au plus autant de fausses
  // alertes, et fait strictement mieux sur l'un des deux.
  const gagne = (c, k) => c.vus >= k.vus && c.fausses <= k.fausses && (c.vus > k.vus || c.fausses < k.fausses);

  // Réentraînement : duel causal (chaque modèle appris sur les trous d'avant les N récents,
  // jugé sur ces N), puis le type retenu est réentraîné sur tout l'historique.
  function cycleDeVie(items, y, { champion = "ecart", recents = PARAMS.trousRecents, minDefauts = PARAMS.minDefautsDuel, ...opts } = {}) {
    const ordre = items.map((it, i) => i).sort((a, b) => (items[a].t < items[b].t ? -1 : items[a].t > items[b].t ? 1 : a - b));
    const coupe = Math.max(0, ordre.length - recents);
    const iP = ordre.slice(0, coupe).map((i) => items[i]), yP = ordre.slice(0, coupe).map((i) => y[i]);
    const iR = ordre.slice(coupe).map((i) => items[i]), yR = ordre.slice(coupe).map((i) => y[i]);
    if (!CONSTRUIRE[champion]) champion = "ecart";
    const duel = [champion, ...Object.keys(CONSTRUIRE).filter((t) => t !== champion)].map((type) => {
      const m = iP.length ? CONSTRUIRE[type](iP, yP, opts) : null;
      return { type, nom: NOMS_TYPE[type], ...(m ? { disponible: true, ...bilanSur(m, iR, yR) } : { disponible: false }) };
    });
    const k = duel[0];
    let retenu = champion, raison;
    if (!k.disponible || k.defauts < minDefauts) {
      raison = "not enough labeled defects among the " + iR.length + " recent holes to decide (" + (k.defauts || 0) + ", " + minDefauts + " needed)";
    } else {
      const meilleur = duel.slice(1).filter((c) => c.disponible && gagne(c, k)).sort((a, b) => b.vus - a.vus || a.fausses - b.fausses)[0];
      if (meilleur) { retenu = meilleur.type; raison = meilleur.nom + " does better on the " + iR.length + " recent holes"; }
      else raison = NOMS_TYPE[champion] + " remains the best on the " + iR.length + " recent holes";
    }
    const modele = CONSTRUIRE[retenu](items, y, opts) || modeleEcart(items, opts);
    return { modele, change: modele.type !== champion, raison, duel, nRecents: iR.length, nPasse: iP.length };
  }

  // Dérive : la part d'alertes sur les derniers trous jugés en direct, face au budget. Au-delà
  // du double, le procédé a changé ou le modèle s'emballe : message aux méthodes, pas à
  // l'opérateur. decisions : dans l'ordre du temps.
  function derive(decisions, { budget = PARAMS.partAlertes, fenetre = PARAMS.fenetreDerive, facteur = PARAMS.facteurDerive } = {}) {
    const jug = decisions.filter((d) => d && !NON_JUGES.includes(d.motif)).slice(-fenetre);
    const n = jug.length, alertes = jug.filter((d) => d.alerte).length, taux = n ? alertes / n : 0;
    return { n, alertes, taux, budget, seuil: facteur * budget, fenetre, alerte: n >= fenetre / 2 && taux > facteur * budget };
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
        return "Layer " + d.etape + " · " + s.nom + " " + (d.z > 0 ? "+" : "−") + nf(Math.abs(d.z), 1) +
          " standard deviations (" + nf(d.x, s.dec) + " " + s.unite + " vs. " + nf(d.med, s.dec) + " " + s.unite + " usually)";
      });
  }
  function raisonsArret(it) {
    const r = it.interrompu.codes.map((c) => "Layer " + c.etape + " · " + c.bits.map(libelleBit).join(", ") + " (code " + c.code + ")");
    if (!r.length && it.interrompu.nok) r.push("The drill flagged the cycle (Cycle OK = false)");
    return r;
  }
  // Épaisseur totale percée (somme des couches) trop loin de l'habitude : plus de tol mm et
  // plus de k écarts types robustes des totaux antérieurs. On ne juge pas chaque couche : sur
  // les vraies données, la limite entre deux couches bouge d'un trou à l'autre sans que le
  // trou change (alertes d'épaisseur sur les 730 vrais cycles : 62 par couche, 25 ainsi).
  function ecartsEpaisseur(j, tol = PARAMS.tolEpaisseur, k = PARAMS.kEpaisseur) {
    const t = j && j.total;
    if (!t) return [];
    const lim = Math.max(tol, k * 1.4826 * t.mad), ecart = Math.abs(t.x - t.med);
    if (ecart <= lim) return [];
    return ["Total drilled thickness " + nf(t.x, 2) + " mm vs. " + nf(t.med, 2) + " mm usually (deviation " +
      nf(ecart, 2) + " mm, tolerance " + nf(lim, 1) + " mm)"]
      .concat((j.detail || []).filter((d) => d.k === "distance_m2" && Math.abs(d.x - d.med) > tol).map((d) =>
        "Layer " + d.etape + " · drilled thickness " + nf(d.x, 2) + " mm vs. " + nf(d.med, 2) + " mm usually"));
  }
  // Référence d'un trou : son outil dès minN trous antérieurs, sinon la recette tous outils.
  function jugeable(m, it) {
    return it.nRef >= m.minN ? it : it.secours && it.secours.nRef >= m.minN ? { ...it, ...it.secours, refRecette: true } : null;
  }
  // Motif d'alerte d'un trou jugeable (sans série ni audit), ou null.
  function motifAlerte(m, j, p) {
    if (j.extreme > m.zHorsDomaine) return "hors_domaine";
    if (ecartsEpaisseur(j, m.tolEpaisseur ?? PARAMS.tolEpaisseur, m.kEpaisseur ?? PARAMS.kEpaisseur).length) return "epaisseur";
    // le score fin n'est pas fait pour la référence de secours (chaque outil a son niveau
    // d'effort) : là, seuls l'écart extrême et l'épaisseur alertent
    if (p > m.seuil && !j.refRecette) return "modele";
    return null;
  }
  // Faut-il demander une vérification humaine ? Le modèle ne déclare jamais un trou conforme.
  // Seuls les trous que la perceuse a laissés passer peuvent déclencher une alerte.
  function decider(modele, it, { aleatoire = Math.random } = {}) {
    const m = modele.type === "logistique" && it.groupeCV ? modelePourGroupe(modele, it.groupeCV) : modele;
    const base = { seuil: m.seuil, modele: m.version, modele_sha: modele.sha, pli: m.pli || null };
    if (it.interrompu.oui) return { ...base, demande: false, alerte: false, motif: "interrompu", p: null, raisons: raisonsArret(it) };
    const j = jugeable(m, it);
    // un foret qui s'use vite : alerte à la maintenance, une seule fois pour ce foret, quel que
    // soit le trou (preparer la pose sur le premier trou mené à son terme où elle est connue)
    if (it.usure) {
      return { ...base, demande: true, alerte: true, motif: "usure", p: j ? scorer(m, j.x) : null,
        raisons: raisonsUsure(it.usure).concat(j ? expliquer(j.detail, 2) : []) };
    }
    if (!j) {
      const n = Math.max(it.nRef, (it.secours && it.secours.nRef) || 0);
      return { ...base, demande: false, alerte: false, motif: "reference", p: null,
        raisons: ["Only " + n + " earlier hole" + (n > 1 ? "s" : "") + " for this recipe (" + m.minN +
          " required): no reference yet, the inspection planned in the routing applies"] };
    }
    const p = scorer(m, j.x), raisons = expliquer(j.detail, 3);
    if (j.refRecette) raisons.push("Compared with the recipe across all tools: fewer than " + m.minN + " earlier holes with this tool");
    const motif = motifAlerte(m, j, p);
    if (motif) {
      const ep = motif === "epaisseur" ? ecartsEpaisseur(j, m.tolEpaisseur ?? PARAMS.tolEpaisseur, m.kEpaisseur ?? PARAMS.kEpaisseur) : [];
      const pourquoi = ep.length ? ep.concat(raisons.filter((r) => !/drilled thickness/.test(r))) : raisons;
      // Série : le trou précédent de la même référence s'écartait déjà. Sur les vraies données,
      // les alertes viennent par séries de trous consécutifs (changement de montage ou de
      // matière pendant l'essai) : une seule alerte, au premier trou de la série.
      const pr = j.precedent, jp = pr && !pr.interrompu.oui ? jugeable(m, pr) : null;
      if (jp && motifAlerte(m, jp, scorer(m, jp.x))) {
        return { ...base, demande: false, alerte: false, motif: "serie", p,
          raisons: ["The previous hole of this recipe already deviated: the alert went out on the first hole of the series"].concat(pourquoi) };
      }
      return { ...base, demande: true, alerte: true, motif, p, raisons: pourquoi };
    }
    if (aleatoire() < m.tauxAudit) {
      return { ...base, demande: true, alerte: false, motif: "audit", p,
        raisons: ["No alert · hole drawn at random for sampling inspection (" + nf(m.tauxAudit * 100, 1) + "% of holes)"] };
    }
    return { ...base, demande: false, alerte: false, motif: null, p, raisons };
  }

  // Ce que le modèle a vu sur un trou, pour l'afficher avec ses courbes : chaque couche et le
  // signal qui s'en écarte le plus, l'épaisseur totale percée, et le foret (rang du trou,
  // vitesse d'usure face aux forets mesurés avant lui). ecart : vrai là où le modèle voit de
  // quoi alerter. forets : sortie de usureForets, facultative. null pour un trou non jugé
  // (cycle signalé par la perceuse, pas encore de référence).
  function diagnostic(modele, it, forets = []) {
    const m = modele.type === "logistique" && it.groupeCV ? modelePourGroupe(modele, it.groupeCV) : modele;
    const j = it.interrompu.oui ? null : jugeable(m, it);
    if (!j) return null;
    const nom = Object.fromEntries(SIGNAUX.map((s) => [s.k, s]));
    // le score v0 est en écarts types : un signal alerte au-delà du seuil, sauf sur la
    // référence de secours (là, seuls l'écart extrême et l'épaisseur comptent)
    const seuilZ = m.type === "ecart" && !j.refRecette ? m.seuil : Infinity;
    const alerte = (d) => d.z > seuilZ || risque(d) > m.zHorsDomaine;
    const parCouche = new Map();
    for (const d of j.detail || []) {
      if (!parCouche.has(d.etape)) parCouche.set(d.etape, []);
      parCouche.get(d.etape).push(d);
    }
    // par couche : le signal qui alerte, sinon le plus grand dépassement
    const pire = (ds) => ds.slice().sort((a, b) => alerte(b) - alerte(a) || risque(b) - risque(a) || b.z - a.z)[0];
    const couches = [...parCouche.keys()].sort((a, b) => a - b).map((n) => {
      const d = pire(parCouche.get(n)), s = nom[d.k];
      return { etape: n, k: d.k, signal: s.nom, unite: s.unite, dec: s.dec, x: d.x, med: d.med, z: d.z, ecart: alerte(d) };
    });
    const tol = m.tolEpaisseur ?? PARAMS.tolEpaisseur, k = m.kEpaisseur ?? PARAMS.kEpaisseur, t = j.total;
    const epaisseur = t ? { x: t.x, med: t.med, lim: Math.max(tol, k * 1.4826 * t.mad), ecart: ecartsEpaisseur(j, tol, k).length > 0 } : null;
    // le foret : sa vitesse d'usure se connaît à son trousUsure-ième trou, sa comparaison dès
    // minForetsUsure forets mesurés avant lui ; avant, rien n'est dit
    let foret = null;
    const N = PARAMS.trousUsure;
    for (const f of forets || []) {
      const q = f.points.find((x) => x.key === it.key);
      if (!q) continue;
      const connu = q.rang >= N && f.vitesse != null;
      foret = { outil: f.outil, rang: q.rang, nMesure: N, vitesse: connu ? f.vitesse : null,
        nAvant: connu ? f.nAvant ?? 0 : 0, rapport: connu && f.rapport != null ? f.rapport : null, ecart: connu && !!f.alerte };
      break;
    }
    return { refRecette: !!j.refRecette, nRef: j.nRef, couches, epaisseur, foret };
  }

  return {
    SIGNAUX, NOMS_CARAC, COUTS, PARAMS, MOTIFS, MOTIFS_SANS_ALERTE, BITS,
    mediane, medMad, quantile, empreinte, lireNombre, wilson, auc, courbeROC,
    etapesDuProgramme, signature, essaiDuChemin, matiereEtape, titaneDuProgramme, usureForets,
    etapesDe, bitsAnormaux, libelleBit, interrompu, mesures,
    caracteristiques, preparer, evaluerTrou, scoreEcart, entrainer, predire, scorer, etiquette,
    validationCroisee, metriques, seuilOptimal, seuilParBudget, modeleForet, scoreForet, modeleEcart, modeleLogistique,
    modelePourGroupe, NOMS_TYPE, bilanSur, cycleDeVie, derive, expliquer, ecartsEpaisseur, decider, diagnostic,
  };
});
