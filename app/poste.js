// Poste de perçage et modèle : deux onglets que seule l'app Electron (desktop/) ajoute à la
// page. Chargé après index.html, dont il réutilise l'état et les outils (S, base, sb,
// samplesOf, pool, exCurve, medianCurve, theme, baseLayout, store…), et après modele.js
// (window.Modele : référence causale, écarts, modèles, décision).
//
// Poste de perçage : un trou arrive (cycle rejoué depuis la base, ou fichier écrit par la
// perceuse dans le dossier surveillé), ses courbes se tracent face à la référence de sa
// recette et de son outil, puis le modèle dit s'il faut le faire vérifier. Si oui,
// l'opérateur vérifie le trou et répond par un des trois boutons ; le verdict part en base
// (enregistrer_verdict) et sert d'étiquette au réentraînement : l'humain dans la boucle.
//
// Modèle : entraîner, évaluer honnêtement (validation croisée par essai), choisir le seuil
// au coût le plus bas, et décider du modèle utilisé au poste.

(() => {
  "use strict";
  const M = window.Modele;
  if (!M || typeof ONGLETS === "undefined") return;

  // ---------------------------------------------------------------- style
  document.head.insertAdjacentHTML("beforeend", `<style>
.po-bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin-bottom: var(--space-3); }
.po-bar .spacer { flex: 1; }
.po-bar label.field select { min-width: 150px; }
.po-perceuse { display: inline-flex; align-items: center; gap: var(--space-2); font-weight: 600; }
.po-perceuse i { width: 9px; height: 9px; border-radius: 50%; background: var(--axis); }
.po-perceuse.on i { background: var(--good); box-shadow: 0 0 0 3px var(--good-soft); }
.po-main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(340px, 420px); gap: var(--space-3); align-items: start; }
@media (max-width: 1180px) { .po-main { grid-template-columns: 1fr; } }
.po-plot { height: 470px; }
.po-readout { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); min-height: 16px; margin: 2px 0 var(--space-2); }
.po-carte { display: grid; gap: var(--space-3); }
.po-carte h2 { margin: 0; font-size: 20px; line-height: 26px; font-weight: 600; letter-spacing: -.01em; }
.po-carte .lead { margin: 0; color: var(--text-2); }
.po-carte ul.raisons { margin: 0; padding-left: 18px; display: grid; gap: var(--space-1); font-size: 13px; line-height: 19px; }
.po-verdicts { display: grid; gap: var(--space-2); }
.po-verdicts button { justify-content: flex-start; height: 48px; padding: 0 var(--space-4); font-size: 15px; }
.po-verdicts button kbd { margin-left: auto; font-family: var(--font-mono); font-size: 12px; font-weight: 500; color: var(--muted);
  border: 1px solid var(--border-strong); border-radius: var(--radius-xs); padding: 1px 6px; }
.po-verdicts button.ok:hover { background: var(--good-soft); border-color: var(--good); }
.po-verdicts button.nok:hover { background: var(--critical-soft); border-color: var(--critical); }
.po-verdicts button.esc:hover { background: var(--warning-soft); border-color: var(--warning); }
.po-verdicts button .ar-ico { width: 18px; height: 18px; }
.po-meta { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); font-size: 12px; color: var(--muted); }
.po-meta b { color: var(--text-2); font-weight: 600; }
.po-calme > .ar-status, .po-carte .ar-ai__head .ar-status { justify-self: start; }
.po-calme { display: grid; gap: var(--space-2); padding: var(--space-4); background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-md); }
.po-attente { padding: var(--space-6) var(--space-4); text-align: center; color: var(--muted); background: var(--surface); border: 1px dashed var(--border-strong); border-radius: var(--radius-md); }
.po-attente b { display: block; color: var(--text); font-size: 15px; margin-bottom: var(--space-1); }
.po-session { margin-top: var(--space-4); }
@media (min-width: 1000px) { #tab-poste .kpis, #tab-modele .kpis { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
.po-cibles { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
#tab-modele .intro, #tab-poste .intro { margin: 0 0 var(--space-3); max-width: 92ch; color: var(--text-2); }
#tab-modele .toolbar label.field select { min-width: 130px; }
table.data td.verdict-conforme { color: var(--good-ink); font-weight: 600; }
table.data td.verdict-non_conforme { color: var(--critical); font-weight: 600; }
table.data td.verdict-escalade { color: var(--warning-ink); font-weight: 600; }
</style>`);

  const ICO = {
    check: '<path d="M20 6 9 17l-5-5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    escalade: '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    stop: '<rect width="14" height="14" x="5" y="5" rx="2"/>',
  };
  const ic = (n) => (ICO[n] ? '<svg class="ar-ico" viewBox="0 0 24 24" aria-hidden="true">' + ICO[n] + "</svg>" : ico(n));

  // ---------------------------------------------------------------- onglets
  $("#tabs").insertAdjacentHTML("afterbegin",
    '<button role="tab" data-tab="poste" aria-selected="false">Poste de perçage</button>' +
    '<button role="tab" data-tab="modele" aria-selected="false">Modèle</button>');
  $("#tab-explo").insertAdjacentHTML("beforebegin", '<section id="tab-poste" hidden></section><section id="tab-modele" hidden></section>');
  $("#tab-poste").innerHTML = `
    <p class="intro">Chaque trou percé arrive ici. Le modèle le compare aux trous précédents de la même recette avec le même outil
      et dit s'il faut le faire vérifier. Il ne déclare jamais un trou conforme : c'est l'opérateur qui tranche, et chaque réponse
      sert à réentraîner le modèle.</p>
    <div class="po-bar">
      <span class="po-perceuse" id="po-perceuse"><i></i><span>Perceuse non branchée</span></span>
      <button id="po-brancher">${ic("plug")}Brancher un dossier…</button>
      <button id="po-debrancher" class="ghost" hidden>${ic("stop")}Débrancher</button>
      <span class="spacer"></span>
      <label class="field">Trou à rejouer
        <select id="po-mode">
          <option value="hasard">Au hasard</option>
          <option value="alerte">Un trou que le modèle signale</option>
          <option value="calme">Un trou sans alerte</option>
          <option value="suite">Le suivant dans l'ordre</option>
        </select>
      </label>
      <label class="field">Vitesse
        <select id="po-vitesse"><option value="1">Temps réel</option><option value="5">× 5</option><option value="10">× 10</option><option value="25">× 25</option></select>
      </label>
      <button class="primary" id="po-rejouer">${ic("play")}Rejouer un perçage</button>
    </div>
    <div class="po-main">
      <div class="tile">
        <div class="head"><h3 id="po-titre">Courbes du trou</h3><span class="ar-readout" id="po-recette"></span></div>
        <div class="po-readout ar-readout" id="po-readout"></div>
        <div class="po-plot" id="po-plot"></div>
      </div>
      <div id="po-carte"></div>
    </div>
    <h3 class="section-title">Session</h3>
    <div class="kpis" id="po-kpis"></div>
    <div class="tablewrap"><table class="data static" id="po-journal"></table></div>`;
  $("#tab-modele").innerHTML = `
    <p class="intro">Le modèle apprend à reconnaître les trous qui méritent une vérification. Il est évalué honnêtement : chaque essai
      est mis de côté à son tour, et le modèle est jugé sur un essai qu'il n'a jamais vu. Le seuil est choisi pour coûter le moins cher,
      avec les chiffres de nos rapports : un contrôle de 5 minutes ≈ ${M.COUTS.controle} €, un trou raté repris au poste ≈ ${M.COUTS.poste} €,
      découvert en aval bien plus.</p>
    <div class="toolbar">
      <label class="field">Modèle
        <select id="mo-type">
          <option value="ecart">v0 · score d'écart (sans étiquettes)</option>
          <option value="logistique">v1 · régression logistique (apprend des verdicts)</option>
        </select>
      </label>
      <label class="field">Étiquettes <select id="mo-source"></select></label>
      <label class="field">Premier article
        <select id="mo-minn"><option value="5">5 trous</option><option value="10" selected>10 trous</option><option value="15">15 trous</option><option value="20">20 trous</option></select>
      </label>
      <label class="field">Alertes visées (v0)
        <select id="mo-part"><option value="0.01">1 % des trous</option><option value="0.02">2 %</option><option value="0.03" selected>3 %</option><option value="0.05">5 %</option></select>
      </label>
      <label class="field">Fausses alertes max (v1)
        <select id="mo-famax"><option value="5">5 pour 1 000</option><option value="10">10 pour 1 000</option><option value="20">20 pour 1 000</option><option value="34" selected>34 pour 1 000</option></select>
      </label>
      <label class="field">Trou raté vu en aval
        <select id="mo-aval"><option value="500">500 € (× 3)</option><option value="835" selected>835 € (× 5)</option><option value="1670">1 670 € (× 10)</option></select>
      </label>
      <span class="spacer"></span>
      <button class="primary" id="mo-go">Entraîner et évaluer</button>
      <button id="mo-use" disabled>Utiliser au poste</button>
    </div>
    <div class="notice" id="mo-statut"></div>
    <div class="kpis" id="mo-kpis"></div>
    <div class="grid" id="mo-grid"></div>`;

  ONGLETS.poste = { section: "#tab-poste", sansDonnees: true, filtres: false, rendre: () => rendrePoste() };
  ONGLETS.modele = { section: "#tab-modele", sansDonnees: false, filtres: false, rendre: () => rendreModele() };

  // ---------------------------------------------------------------- état
  const P = {
    modele: store.get("modele.v1", null),
    verdicts: new Map(), verdictsCharges: false, verdictsErreur: null,
    items: null, itemsCle: "",
    session: [], live: [], courant: null, attente: [],
    dossier: null, anim: null, refCache: new Map(), curseur: 0,
    file: store.get("verdicts.file", []),
    eval: null,
  };
  const COUTS = () => ({ ...M.COUTS, aval: Number($("#mo-aval").value) || M.COUTS.aval });

  // Recette et outil d'un trou. Un trou de la base tient sa recette de S.recettes ; un
  // fichier de la perceuse porte la sienne (_sig, lue dans sa table Program).
  const sigDe = (row) => row._sig ?? (row.recette && S.recettes && S.recettes.get(row.recette) ? M.signature(S.recettes.get(row.recette).steps) : null);
  const outilDe = (row) => row.essai || row.head_uid || null;
  const CTX = { signature: sigDe, outil: outilDe };
  const historique = () => [...S.cycles.values(), ...P.live];
  const dbId = (row) => S.db.get(row.key)?.id ?? null;
  const verdictDe = (row) => { const id = dbId(row); return id != null ? P.verdicts.get(id) : row._sha ? P.verdicts.get("sha:" + row._sha) : null; };
  const vraiDe = (row) => { const j = S.joins.get(row.source_file); return j && j.anomaly != null ? { anomaly: j.anomaly } : {}; };
  const LIB_VERDICT = { conforme: "Conforme", non_conforme: "Non conforme", escalade: "Escaladé" };

  function preparation() {
    const rows = [...S.cycles.values()];
    const cle = rows.length + "|" + (S.recettes ? S.recettes.size : 0);
    if (!P.items || P.itemsCle !== cle) { P.items = M.preparer(rows, CTX); P.itemsCle = cle; }
    return P.items;
  }
  function modeleCourant() {
    if (!P.modele && S.cycles.size) P.modele = M.modeleEcart(preparation());
    return P.modele;
  }
  const libModele = (m) => !m ? "aucun" : m.type === "logistique"
    ? "v1 · régression logistique (" + plural(m.nEntrainement || 0, "trou") + " étiqueté" + ((m.nEntrainement || 0) > 1 ? "s" : "") + ")"
    : "v0 · score d'écart (" + nf((m.partAlertes || 0) * 100, 0) + " % d'alertes visées)";

  // ---------------------------------------------------------------- verdicts en base
  async function chargerVerdicts() {
    if (!sb) return;
    try {
      const tous = [];
      for (let i = 0; ; i += base.PAGE) {
        const page = await base.check(sb.from("v_verdict_dernier").select("cycle_id,source_sha256,verdict,motif,cree_le,operateur_email").range(i, i + base.PAGE - 1));
        tous.push(...page);
        if (page.length < base.PAGE) break;
      }
      P.verdicts = new Map();
      for (const v of tous) {
        if (v.cycle_id != null) P.verdicts.set(v.cycle_id, v);
        if (v.source_sha256) P.verdicts.set("sha:" + v.source_sha256, v);
      }
      P.verdictsErreur = null;
    } catch (err) {
      P.verdictsErreur = err.message;
    }
    P.verdictsCharges = true;
  }
  async function viderFile() {
    if (!P.file.length || !sb) return;
    const reste = [];
    for (const doc of P.file) {
      const { data, error } = await sb.rpc("enregistrer_verdict", { p: doc });
      if (error) reste.push(doc);
      else if (data && data.cycle_id != null) P.verdicts.set(data.cycle_id, { verdict: doc.verdict, motif: doc.motif, cree_le: new Date().toISOString() });
    }
    if (reste.length < P.file.length) toast(plural(P.file.length - reste.length, "verdict") + " en attente envoyé" + (P.file.length - reste.length > 1 ? "s" : "") + " en base");
    P.file = reste;
    store.set("verdicts.file", P.file);
  }
  setInterval(() => { if (!document.body.classList.contains("locked")) viderFile().catch(() => {}); }, 60000);

  // ---------------------------------------------------------------- perceuse (dossier surveillé)
  function majPerceuse() {
    const on = !!P.dossier, el = $("#po-perceuse");
    el.classList.toggle("on", on);
    el.lastElementChild.textContent = on ? "Perceuse branchée · dossier « " + P.dossier.nom + " »" + (P.attente.length ? " · " + plural(P.attente.length, "cycle") + " en attente" : "") : "Perceuse non branchée";
    $("#po-brancher").hidden = on;
    $("#po-debrancher").hidden = !on;
  }
  $("#po-brancher").onclick = async () => {
    if (!window.poste) return toast("Branchement disponible dans l'application de bureau seulement.");
    try {
      const choix = await window.poste.choisirDossier();
      if (!choix) return;
      const r = await window.poste.surveiller({ traiterExistants: false });
      P.dossier = { nom: r.nom };
      majPerceuse();
      toast("Perceuse branchée : chaque nouveau fichier de « " + r.nom + " » sera analysé" + (r.deja ? " (" + plural(r.deja, "fichier") + " déjà présent" + (r.deja > 1 ? "s" : "") + ", ignoré" + (r.deja > 1 ? "s" : "") + ")" : ""));
    } catch (err) { toast("Branchement impossible : " + err.message); }
  };
  $("#po-debrancher").onclick = async () => {
    try { await window.poste.arreter(); } catch {}
    P.dossier = null; P.attente = [];
    majPerceuse();
  };
  if (window.poste) {
    window.poste.surFichier((msg) => {
      if (msg.erreur) return toast(msg.erreur);
      P.attente.push(msg);
      majPerceuse();
      if (!P.courant || P.courant.phase === "fini" || P.courant.phase === "verdict" || P.courant.phase === "erreur") suivantDeLaPerceuse();
    });
  }
  async function suivantDeLaPerceuse() {
    const msg = P.attente.shift();
    majPerceuse();
    if (!msg) return;
    if (S.tab !== "poste") setTab("poste");
    const file = new File([msg.octets], msg.nom);
    const out = await pool.run(file, true);
    if (!out.ok) { toast("Fichier illisible : " + msg.nom + " (" + out.error + ")"); return suivantDeLaPerceuse(); }
    const row = out.summary;
    const essai = M.essaiDuChemin(msg.chemin);
    row.essai = essai ? essai.libelle : null;
    row.fournisseur = essai ? essai.fournisseur : null;
    row._sig = M.signature(M.etapesDuProgramme(out.program));
    row._sha = msg.sha256;
    row.key = "perceuse|" + msg.sha256;
    rejouer(row, "perceuse", { mesures: out, sha256: msg.sha256, chemin: msg.chemin });
  }

  // ---------------------------------------------------------------- rejeu d'un perçage
  function choisirTrou(mode) {
    const items = preparation().filter((it) => S.db.has(it.key));
    if (!items.length) return null;
    const m = modeleCourant(), fixe = () => 1;
    let cands = items;
    if (mode === "alerte") {
      const fort = items.filter((it) => { const d = M.decider(m, it, { aleatoire: fixe }); return d.alerte && (d.motif === "modele" || d.motif === "hors_domaine"); });
      cands = fort.length ? fort : items.filter((it) => M.decider(m, it, { aleatoire: fixe }).alerte);
    } else if (mode === "calme") {
      cands = items.filter((it) => !M.decider(m, it, { aleatoire: fixe }).demande);
    } else if (mode === "suite") {
      const tri = items.slice().sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
      const it = tri[P.curseur % tri.length];
      P.curseur++;
      return it.row;
    }
    if (!cands.length) cands = items;
    return cands[Math.floor(Math.random() * cands.length)].row;
  }
  $("#po-rejouer").onclick = () => {
    if (!S.cycles.size) return toast("Les cycles ne sont pas encore lus en base.");
    const row = choisirTrou($("#po-mode").value);
    if (row) rejouer(row, "rejeu");
  };
  $("#po-vitesse").value = String(store.get("poste.vitesse", 10));
  $("#po-vitesse").onchange = (e) => store.set("poste.vitesse", Number(e.target.value));

  function arreterAnim() {
    if (P.anim) cancelAnimationFrame(P.anim);
    P.anim = null;
  }
  // Profondeur depuis la première position lue, jusqu'au fond du trou (le retrait n'est pas tracé).
  function profondeurs(s) {
    const n = s.pos.length;
    let p0 = NaN;
    for (let i = 0; i < n; i++) if (Number.isFinite(s.pos[i])) { p0 = s.pos[i]; break; }
    const d = new Float32Array(n);
    let fond = 0, iFond = n - 1;
    for (let i = 0; i < n; i++) {
      const v = Number.isFinite(s.pos[i]) ? Math.abs(s.pos[i] - p0) : NaN;
      d[i] = v;
      if (v > fond) { fond = v; iFond = i; }
    }
    return { d, iFond, fond };
  }

  // Référence affichée : médiane des courbes de jusqu'à 8 trous antérieurs de la même recette
  // avec le même outil, menés à leur terme (mesures lues en base, en cache).
  async function chargerReference(row) {
    const sig = sigDe(row), outil = outilDe(row), t = String(row.started_at || "9999");
    const cands = [...S.cycles.values()]
      .filter((h) => h.key !== row.key && S.db.has(h.key) && sigDe(h) === sig && outilDe(h) === outil && String(h.started_at) < t && !M.interrompu(h).oui)
      .sort((a, b) => (a.started_at < b.started_at ? 1 : -1)).slice(0, 8);
    if (cands.length < 3) return null;
    const cle = cands.map((c) => c.key).join(",");
    if (!P.refCache.has(cle)) P.refCache.set(cle, Promise.all(cands.map((h) => exCurve(h))).then((cs) => ({ n: cs.length, ...medianCurve(cs) })));
    return P.refCache.get(cle);
  }

  function initPlot(row) {
    const T = theme(), el = $("#po-plot");
    const traces = [
      { type: "scatter", mode: "lines", x: [], y: [], yaxis: "y", name: "Référence", legendgroup: "ref", line: { color: T.muted, width: 2, dash: "dot" }, hovertemplate: "%{y:.2f} A<extra>référence</extra>" },
      { type: "scatter", mode: "lines", x: [], y: [], yaxis: "y2", name: "Référence", legendgroup: "ref", showlegend: false, line: { color: T.muted, width: 2, dash: "dot" }, hovertemplate: "%{y:.3f} A<extra>référence</extra>" },
      { type: "scattergl", mode: "lines", x: [], y: [], yaxis: "y", name: "Couple du trou", line: { color: T.torque, width: 1.5 }, hovertemplate: "%{y:.2f} A<extra>couple</extra>" },
      { type: "scattergl", mode: "lines", x: [], y: [], yaxis: "y2", name: "Poussée du trou", line: { color: T.thrust, width: 1.5 }, hovertemplate: "%{y:.3f} A<extra>poussée</extra>" },
    ];
    const L = baseLayout({ hovermode: "x unified", margin: { l: 56, r: 12, t: 30, b: 44 }, showlegend: true, legend: { orientation: "h", y: 1.08, x: 0 } });
    L.yaxis = { ...L.yaxis, domain: [0.54, 1], title: { ...(L.yaxis && L.yaxis.title), text: "Couple · A" } };
    L.yaxis2 = Arion.plotly.axis({ domain: [0, 0.46], title: { text: "Poussée · A" } });
    L.xaxis = { ...L.xaxis, anchor: "y2", title: { ...(L.xaxis && L.xaxis.title), text: "Profondeur · mm" } };
    L.shapes = []; L.annotations = [];
    Plotly.react(el, traces, L, PCONF);
    $("#po-titre").textContent = (row.source_file || "Trou") + (row.started_at ? " · " + String(row.started_at).replace("T", " ") : "");
    $("#po-recette").textContent = [rcode(row.recette) !== "—" ? rcode(row.recette) : null, sigDe(row), row.essai ? dtCode(row.essai) : null].filter(Boolean).join(" · ");
  }

  async function rejouer(row, source, extra = {}) {
    arreterAnim();
    P.courant = { row, source, phase: "percage", ...extra };
    rendreCarte();
    let m;
    try { m = extra.mesures || (await samplesOf(row.key)); } catch (err) { m = null; P.courant.erreur = err.message; }
    if (!m || !m.samples) { P.courant.phase = "erreur"; P.courant.erreur = P.courant.erreur || "mesures introuvables"; rendreCarte(); return; }
    if (P.courant.row !== row) return;
    const s = m.samples, rate = m.rate || 100, { d, iFond, fond } = profondeurs(s);
    initPlot(row);
    const el = $("#po-plot"), T = theme();
    chargerReference(row).then((ref) => {
      if (!ref || P.courant.row !== row) return;
      Plotly.restyle(el, { x: [ref.x, ref.x], y: [ref.tq, ref.th], name: ["Référence · médiane de " + ref.n + " trous antérieurs", null] }, [0, 1]);
    }).catch(() => {});
    const total = iFond + 1, t0 = performance.now(), vitesse = Number($("#po-vitesse").value) || 10;
    let i = 0, etape = null, dernierTexte = 0;
    const shapes = [], annots = [];
    const tick = (now) => {
      if (P.courant.row !== row) return;
      const cible = Math.min(total, Math.max(i + 1, Math.floor(((now - t0) / 1000) * rate * vitesse)));
      const xs = [], tq = [], th = [];
      for (let j = i; j < cible; j++) {
        if (!Number.isFinite(d[j])) continue;
        xs.push(d[j]); tq.push(Number.isFinite(s.tq[j]) ? s.tq[j] : null); th.push(Number.isFinite(s.th[j]) ? s.th[j] : null);
        const st = s.step[j];
        if (Number.isFinite(st) && st > 0 && st !== etape) {
          if (etape != null) {
            shapes.push({ type: "line", xref: "x", yref: "paper", x0: d[j], x1: d[j], y0: 0, y1: 1, line: { color: T.axis, width: 1, dash: "dot" } });
          }
          annots.push({ xref: "x", yref: "paper", x: d[j], y: 1.0, yanchor: "bottom", xanchor: "left", showarrow: false, text: "Couche " + st, font: { size: 11, color: T.muted } });
          etape = st;
          Plotly.relayout(el, { shapes: shapes.slice(), annotations: annots.slice() });
        }
      }
      if (xs.length) Plotly.extendTraces(el, { x: [xs, xs], y: [tq, th] }, [2, 3]);
      i = cible;
      if (now - dernierTexte > 100 || i >= total) {
        dernierTexte = now;
        const k = Math.max(0, i - 1);
        $("#po-readout").innerHTML = "<span>Couche " + (etape ?? "—") + "</span><span>Profondeur " + nf(d[k], 1) + " mm</span><span>Couple " + nf(s.tq[k], 2) +
          " A</span><span>Poussée " + nf(s.th[k], 3) + " A</span><span>" + (source === "perceuse" ? "Cycle reçu de la perceuse" : vitesse > 1 ? "Rejeu × " + vitesse : "Temps réel") + "</span>";
        const prog = $("#po-prog"), av = $("#po-avance");
        if (prog) prog.style.width = Math.round((100 * i) / total) + "%";
        if (av) av.textContent = "Couche " + (etape ?? "—") + " · " + nf(d[k], 1) + " mm sur " + nf(fond, 1) + " mm";
      }
      if (i < total) P.anim = requestAnimationFrame(tick);
      else { P.anim = null; finir(); }
    };
    P.anim = requestAnimationFrame(tick);
  }

  function finir() {
    const c = P.courant;
    const it = M.evaluerTrou(c.row, historique(), CTX);
    const d = M.decider(modeleCourant(), it);
    Object.assign(c, { it, d, phase: d.demande ? "decision" : "fini", heure: new Date() });
    P.session.unshift(c);
    if (!S.db.has(c.row.key)) P.live.push(c.row);
    rendreCarte();
    rendreSession();
    if (d.demande) setTimeout(() => $("#po-carte button[data-verdict]")?.focus(), 50);
    else if (P.attente.length) setTimeout(suivantDeLaPerceuse, 1500);
  }

  async function enregistrer(verdict) {
    const c = P.courant;
    if (!c || (c.phase !== "decision" && c.phase !== "fini")) return;
    const row = c.row, d = c.d || {};
    const motif = c.phase === "fini" ? "manuel" : d.motif || "manuel";
    const doc = {
      cycle_id: dbId(row), box_sn: row.box_sn ?? null, drilling_cycle_id: row.cycle_id ?? null,
      source_file: row.source_file ?? null, source_sha256: c.sha256 || null,
      verdict, motif, alerte: c.phase === "decision" ? !!d.alerte : false,
      score: Number.isFinite(d.p) ? d.p : null, seuil: Number.isFinite(d.seuil) ? d.seuil : null,
      modele: d.modele || null, modele_sha: d.modele_sha || null, raisons: d.raisons || [],
    };
    c.phase = "verdict";
    c.verdict = { verdict, motif, envoi: "envoi…" };
    rendreCarte();
    try {
      const { data, error } = await sb.rpc("enregistrer_verdict", { p: doc });
      if (error) throw new Error(error.message);
      c.verdict.envoi = "enregistré en base";
      const v = { verdict, motif, cree_le: new Date().toISOString() };
      if (data && data.cycle_id != null) P.verdicts.set(data.cycle_id, v);
      if (doc.source_sha256) P.verdicts.set("sha:" + doc.source_sha256, v);
    } catch (err) {
      P.file.push(doc);
      store.set("verdicts.file", P.file);
      c.verdict.envoi = "gardé sur ce poste, envoi plus tard (" + err.message + ")";
    }
    rendreCarte();
    rendreSession();
    if (P.attente.length) setTimeout(suivantDeLaPerceuse, 1200);
  }
  document.addEventListener("keydown", (e) => {
    if (S.tab !== "poste" || !P.courant || P.courant.phase !== "decision") return;
    if (e.target.closest && e.target.closest("input, select, textarea")) return;
    const v = { 1: "conforme", 2: "non_conforme", 3: "escalade" }[e.key];
    if (v) { e.preventDefault(); enregistrer(v); }
  });
  $("#tab-poste").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-verdict]");
    if (b) return enregistrer(b.dataset.verdict);
    if (e.target.closest("#po-demander")) { P.courant.phase = "decision"; P.courant.d = { ...P.courant.d, motif: "manuel", demande: true, alerte: false }; rendreCarte(); }
    if (e.target.closest("#po-suivant")) { const row = choisirTrou($("#po-mode").value); if (row) rejouer(row, "rejeu"); }
  });

  // ---------------------------------------------------------------- affichage du poste
  // Score rapporté au seuil, en cinq barres : le seuil tombe entre la 2e et la 3e.
  const conf = (p, seuil, type) => {
    if (!Number.isFinite(p)) return "";
    const on = Math.max(0, Math.min(5, Math.round((p / Math.max(seuil, 1e-9)) * 2.5)));
    return '<span class="ar-conf" title="Score rapporté au seuil d\'alerte"><span class="ar-conf__bar">' +
      Array.from({ length: 5 }, (_, i) => "<i" + (i < on ? ' class="on"' : "") + "></i>").join("") + "</span>" +
      '<span class="ar-readout">' + (type === "logistique" ? "p = " + nf(p * 100, 1) + " % · seuil " + nf(seuil * 100, 1) + " %" : "écart " + nf(p, 1) + " σ · seuil " + nf(seuil, 1) + " σ") + "</span></span>";
  };
  function boutonsVerdict() {
    return '<div class="po-verdicts">' +
      '<button class="ok" data-verdict="conforme">' + ic("check") + "Trou conforme<kbd>1</kbd></button>" +
      '<button class="nok" data-verdict="non_conforme">' + ic("x") + "Trou non conforme, à reprendre<kbd>2</kbd></button>" +
      '<button class="esc" data-verdict="escalade">' + ic("escalade") + "Escalader au contrôle qualité<kbd>3</kbd></button></div>";
  }
  function metaTrou(c) {
    const row = c.row, it = c.it;
    const deja = verdictDe(row);
    return '<div class="po-meta">' +
      "<span><b>Source</b> " + (c.source === "perceuse" ? "perceuse · " + esc(c.chemin || row.source_file) : "rejeu de la base") + "</span>" +
      (it ? "<span><b>Référence</b> " + plural(it.nRef, "trou") + " antérieur" + (it.nRef > 1 ? "s" : "") + "</span>" : "") +
      (row.head_local_counter_1 != null ? "<span><b>Compteur outil</b> " + nf(row.head_local_counter_1, 0) + "</span>" : "") +
      (deja && c.phase !== "verdict" ? "<span><b>Déjà jugé</b> " + LIB_VERDICT[deja.verdict] + "</span>" : "") +
      "</div>";
  }
  function rendreCarte() {
    const el = $("#po-carte"), c = P.courant, m = modeleCourant();
    if (!c) {
      el.innerHTML = '<div class="po-attente"><b>En attente d\'un trou</b>Branchez le dossier de la perceuse, ou rejouez un perçage enregistré en base.' +
        (m ? '<div style="margin-top:var(--space-3)"><span class="ar-aitag">' + esc(libModele(m)) + "</span></div>" : "") + "</div>";
      return;
    }
    if (c.phase === "percage") {
      el.innerHTML = '<div class="po-attente"><b>Perçage en cours</b><span class="ar-readout" id="po-avance">lecture des mesures…</span>' +
        '<div class="progress wide" style="margin:var(--space-3) 0"><div id="po-prog"></div></div>Le modèle jugera le trou dès la sortie de l\'outil.</div>';
      return;
    }
    if (c.phase === "erreur") {
      el.innerHTML = '<div class="ar-notice ar-notice--crit">' + ico("octagon-x") + '<p class="ar-notice__title">Trou illisible</p><p>' + esc(c.erreur) + "</p></div>";
      return;
    }
    const d = c.d || {};
    if (c.phase === "fini") {
      el.innerHTML = '<div class="po-calme">' +
        '<span class="ar-status ar-status--info">' + ico("circle-check") + "Aucune alerte</span>" +
        "<h2>Contrôle habituel par échantillonnage</h2>" +
        '<p class="lead">Le modèle ne voit pas de raison de faire vérifier ce trou. Il ne le déclare pas conforme pour autant : le contrôle prévu par la gamme s\'applique.</p>' +
        '<div class="po-meta"><span class="ar-aitag">' + esc(d.modele || "modèle") + " · estimé</span>" + conf(d.p, d.seuil, m && m.type) + "</div>" +
        metaTrou(c) +
        '<div class="toolbar" style="margin:0"><button id="po-demander" class="ghost">Je veux vérifier ce trou</button><span class="spacer"></span>' +
        (c.source === "rejeu" ? '<button id="po-suivant">Trou suivant</button>' : "") + "</div></div>";
      return;
    }
    if (c.phase === "decision") {
      const titre = d.motif === "audit" ? "Contrôle par échantillonnage" : d.motif === "manuel" ? "Vérification demandée" : "Vérifiez ce trou";
      el.innerHTML = '<div class="ar-ai ar-ai--alert po-carte">' +
        '<div class="ar-ai__head"><span class="ar-status ' + (d.alerte ? "ar-status--watch" : "ar-status--info") + '">' + ico(d.alerte ? "triangle-alert" : "scan-line") + esc(M.MOTIFS[d.motif] || d.motif) + "</span>" +
        '<span class="ar-aitag">' + esc(d.modele || "règle") + " · estimé</span></div>" +
        "<h2>" + titre + "</h2>" +
        (d.raisons && d.raisons.length ? '<ul class="raisons">' + d.raisons.map((r) => "<li>" + esc(r) + "</li>").join("") + "</ul>" : "") +
        (Number.isFinite(d.p) ? '<div class="ar-ai__meta">' + conf(d.p, d.seuil, m && m.type) + "</div>" : "") +
        '<p class="lead">Vérifiez le trou (diamètre, état de surface, bavure, délaminage), puis répondez :</p>' +
        boutonsVerdict() + metaTrou(c) + "</div>";
      return;
    }
    if (c.phase === "verdict") {
      const v = c.verdict, cls = v.verdict === "conforme" ? "ar-status--ok" : v.verdict === "non_conforme" ? "ar-status--nok" : "ar-status--watch";
      const icone = v.verdict === "conforme" ? "circle-check" : v.verdict === "non_conforme" ? "octagon-x" : "triangle-alert";
      el.innerHTML = '<div class="po-calme">' +
        '<span class="ar-status ' + cls + '">' + ico(icone) + LIB_VERDICT[v.verdict] + "</span>" +
        "<h2>Verdict " + (v.envoi === "enregistré en base" ? "enregistré" : "noté") + "</h2>" +
        '<p class="lead">' + (v.verdict === "non_conforme" ? "Le trou part en reprise au poste, avant la pose de la fixation." : v.verdict === "escalade" ? "Le contrôle qualité tranchera ; le trou reste bloqué d'ici là." : "Le trou continue dans la gamme.") +
        " Ce verdict servira au prochain entraînement du modèle.</p>" +
        '<div class="po-meta"><span><b>État</b> ' + esc(v.envoi) + "</span></div>" + metaTrou(c) +
        (c.source === "rejeu" ? '<div class="toolbar" style="margin:0"><span class="spacer"></span><button class="primary" id="po-suivant">Trou suivant</button></div>' : "") + "</div>";
    }
  }

  function rendreSession() {
    const s = P.session, n = s.length;
    const demandes = s.filter((c) => c.d && c.d.demande || c.verdict).length;
    const alertes = s.filter((c) => c.d && c.d.alerte).length;
    const jug = s.filter((c) => c.verdict);
    const nc = jug.filter((c) => c.verdict.verdict !== "conforme").length;
    const fa = jug.filter((c) => c.verdict.verdict === "conforme" && c.d && c.d.alerte).length;
    const C = COUTS(), gain = nc * (C.aval - C.poste) - demandes * C.controle;
    const kpi = (lbl, val, unit, sub) => '<div class="kpi"><div class="lbl">' + lbl + '</div><div class="val">' + val + (unit ? '<span class="unit">' + unit + "</span>" : "") + '</div><div class="sub">' + sub + "</div></div>";
    $("#po-kpis").innerHTML =
      kpi("Trous percés", nf(n, 0), "", "rejoués ou lus dans le dossier de la perceuse") +
      kpi("Vérifications demandées", nf(demandes, 0), "", plural(alertes, "alerte") + " du modèle ou des règles") +
      kpi("Défauts attrapés", nf(nc, 0), "", "non conformes ou escaladés, avant la pose") +
      kpi("Fausses alertes", n ? nf((1000 * fa) / n, 0) : "—", "‰", plural(fa, "alerte") + " jugée" + (fa > 1 ? "s" : "") + " conforme" + (fa > 1 ? "s" : "")) +
      kpi("Gain estimé", (gain >= 0 ? "" : "−") + nf(Math.abs(gain), 0), "€", "défauts vus au poste plutôt qu'en aval, moins les contrôles");
    const t = $("#po-journal");
    if (!n) { t.innerHTML = "<tbody><tr><td class=\"wrap\">Aucun trou percé dans cette session.</td></tr></tbody>"; return; }
    t.innerHTML = "<thead><tr><th>Heure</th><th>Source</th><th>Trou</th><th>Recette</th><th>Décision</th><th class=\"num\">Score</th><th>Verdict</th></tr></thead><tbody>" +
      s.map((c) => {
        const d = c.d || {}, v = c.verdict;
        return "<tr><td>" + c.heure.toLocaleTimeString("fr-FR") + "</td><td>" + (c.source === "perceuse" ? "Perceuse" : "Rejeu") + "</td><td>" + esc(c.row.source_file || c.row.key) +
          "</td><td>" + esc(rcode(c.row.recette) !== "—" ? rcode(c.row.recette) : sigDe(c.row) || "—") + "</td><td>" + (d.demande ? esc(M.MOTIFS[d.motif] || d.motif) : "Aucune alerte") +
          '</td><td class="num">' + (Number.isFinite(d.p) ? nf(d.p, 3) : "—") + "</td><td class=\"" + (v ? "verdict-" + v.verdict : "") + "\">" + (v ? LIB_VERDICT[v.verdict] : d.demande ? "en attente" : "—") + "</td></tr>";
      }).join("") + "</tbody>";
  }

  async function rendrePoste() {
    majPerceuse();
    if (S.cycles.size && !P.verdictsCharges) { await chargerVerdicts(); viderFile().catch(() => {}); }
    rendreCarte();
    rendreSession();
    const el = $("#po-plot");
    if (!el.data) initPlot({});
    else Plotly.Plots.resize(el);
  }

  // ---------------------------------------------------------------- onglet Modèle
  const NOMS = {
    couple_moy_a: "couple moyen", poussee_moy_a: "poussée moyenne", couple_max_a: "couple max",
    m2_max_a: "poussée max", distance_m2: "épaisseur", duree_s: "durée",
  };
  const nomCarac = (k) => (k === "rms" ? "écart global" : NOMS[k.slice(1)] + (k[0] === "+" ? " au-dessus" : " en dessous"));

  function sources() {
    const items = preparation();
    let nv = 0, nt = 0;
    for (const it of items) {
      if (it.interrompu.oui) continue;
      const v = verdictDe(it.row);
      if (v) nv++;
      if (M.etiquette(vraiDe(it.row), null) != null) nt++;
    }
    return { nv, nt };
  }
  function etiquettes(items, source) {
    return items.map((it) => {
      const v = verdictDe(it.row), vv = v ? v.verdict : null;
      if (source === "verdicts") return M.etiquette({}, vv);
      if (source === "verite") return M.etiquette(vraiDe(it.row), null);
      return M.etiquette(vraiDe(it.row), vv);
    });
  }
  function majSources() {
    const { nv, nt } = sources(), sel = $("#mo-source"), avant = sel.value;
    sel.innerHTML = '<option value="toutes">Verdicts, sinon vérité terrain (' + nf(Math.max(nv, nt), 0) + ")</option>" +
      '<option value="verdicts">Verdicts des opérateurs (' + nf(nv, 0) + ")</option>" +
      '<option value="verite">Vérité terrain jointe (' + nf(nt, 0) + ")</option>";
    sel.value = avant || (nv >= 30 ? "verdicts" : nt ? "verite" : "toutes");
  }

  function evaluer() {
    const items = preparation(), type = $("#mo-type").value;
    const opts = { minN: Number($("#mo-minn").value), partAlertes: Number($("#mo-part").value), faMax: Number($("#mo-famax").value), couts: COUTS() };
    const y = etiquettes(items, $("#mo-source").value);
    let modele, scores = [], ys = [], groupes = [], choix = null, erreur = null, res = null;
    if (type === "logistique") {
      res = M.modeleLogistique(items, y, opts);
      if (res.erreur) erreur = res.erreur;
      else { modele = res.modele; scores = res.cv.oof; ys = res.y; groupes = res.items.map((it) => it.groupeCV); choix = res.choix; }
    } else {
      modele = M.modeleEcart(items, opts);
      items.forEach((it, i) => {
        if (it.interrompu.oui || it.nRef < modele.minN || y[i] == null) return;
        scores.push(M.scoreEcart(it.x)); ys.push(y[i]); groupes.push(it.groupeCV);
      });
      if (ys.some((v) => v === 1)) choix = M.metriques(scores, ys, modele.seuil, opts.couts);
    }
    // ce que le poste aurait demandé sur tout l'historique (tirage d'audit fixe pour la reproductibilité)
    const motifs = {};
    if (modele) {
      let g = 7;
      const alea = () => ((g = (g * 16807) % 2147483647) / 2147483647);
      for (const it of items) {
        const d = M.decider(modele, it, { aleatoire: alea });
        const k = d.demande ? d.motif : "aucune";
        motifs[k] = (motifs[k] || 0) + 1;
      }
    }
    P.eval = { type, modele, scores, ys, groupes, choix, erreur, motifs, opts, n: items.length, res };
    $("#mo-use").disabled = !modele;
    rendreModele();
  }
  $("#mo-go").onclick = () => {
    const b = $("#mo-go");
    b.disabled = true; b.textContent = "Calcul…";
    setTimeout(() => { try { evaluer(); } catch (err) { toast("Évaluation impossible : " + err.message); console.error(err); } b.disabled = false; b.textContent = "Entraîner et évaluer"; }, 30);
  };
  $("#mo-use").onclick = () => {
    if (!P.eval || !P.eval.modele) return;
    P.modele = P.eval.modele;
    store.set("modele.v1", P.modele);
    toast("Le poste utilise maintenant : " + libModele(P.modele));
    rendreModele();
  };

  function rendreModele() {
    if (!S.cycles.size) return;
    if (!P.verdictsCharges) { chargerVerdicts().then(() => { majSources(); rendreModele(); }); }
    if (!$("#mo-source").options.length) majSources();
    const m = modeleCourant(), e = P.eval;
    $("#mo-statut").innerHTML = "<b>Modèle utilisé au poste :</b> " + esc(libModele(m)) + (m ? " · empreinte " + esc(m.sha) + " · créé le " + new Date(m.cree_le).toLocaleString("fr-FR") : "") +
      (P.verdictsErreur ? "<br>Verdicts illisibles en base (" + esc(P.verdictsErreur) + ") : la migration verdict_trou est-elle appliquée ?" : "") +
      (P.file.length ? "<br>" + plural(P.file.length, "verdict") + " en attente d'envoi sur ce poste." : "");
    const kpi = (lbl, val, unit, sub) => '<div class="kpi"><div class="lbl">' + lbl + '</div><div class="val">' + val + (unit ? '<span class="unit">' + unit + "</span>" : "") + '</div><div class="sub">' + sub + "</div></div>";
    const ic95 = (a) => (a && Number.isFinite(a[0]) ? "IC 95 % : " + nf(a[0] * 100, 0) + " à " + nf(a[1] * 100, 0) + " %" : "");
    if (!e) {
      $("#mo-kpis").innerHTML = "";
      $("#mo-grid").innerHTML = '<div class="tile full"><div class="empty">Choisissez un modèle et des étiquettes, puis « Entraîner et évaluer ».</div></div>';
      return;
    }
    if (e.erreur) {
      $("#mo-kpis").innerHTML = "";
      $("#mo-grid").innerHTML = '<div class="tile full"><div class="ar-notice ar-notice--warn">' + ico("triangle-alert") + '<p class="ar-notice__title">Pas assez d\'étiquettes</p><p>' + esc(e.erreur) +
        " Rejouez des perçages au poste et répondez aux vérifications : chaque verdict est une étiquette.</p></div></div>";
      return;
    }
    const c = e.choix, a = e.ys.some((v) => v === 1) && e.ys.some((v) => v === 0) ? M.auc(e.scores, e.ys) : NaN;
    if (c) {
      const f1ok = c.f1 >= 0.9, faok = c.fa1000 <= 5;
      $("#mo-kpis").innerHTML =
        kpi("AUC" + (e.type === "logistique" ? " hors pli" : ""), nf(a, 2), "", "1 = classement parfait, 0,5 = au hasard") +
        kpi("Défauts vus (rappel)", nf(c.rappel * 100, 0), "%", ic95(c.icRappel) + " · " + c.tp + " sur " + (c.tp + c.fn)) +
        kpi("Alertes justes (précision)", Number.isFinite(c.precision) ? nf(c.precision * 100, 0) : "—", "%", ic95(c.icPrecision)) +
        kpi("Fausses alertes", nf(c.fa1000, 1), "‰", "IC 95 % : " + nf(c.icFa1000[0], 1) + " à " + nf(c.icFa1000[1], 1) + " pour 1 000 trous") +
        kpi("Gain estimé", nf(c.gain1000, 0), "€", "pour 1 000 trous, face à aucune alerte");
      $("#mo-statut").insertAdjacentHTML("beforeend", '<div class="po-cibles" style="margin-top:var(--space-2)"><b>Cibles des rapports :</b>' +
        '<span class="ar-status ' + (f1ok ? "ar-status--ok" : "ar-status--watch") + '">' + ico(f1ok ? "circle-check" : "triangle-alert") + "F1 " + nf(c.f1, 2) + " (cible 0,90)</span>" +
        '<span class="ar-status ' + (faok ? "ar-status--ok" : "ar-status--watch") + '">' + ico(faok ? "circle-check" : "triangle-alert") + nf(c.fa1000, 1) + " fausses alertes ‰ (cible 5)</span>" +
        "<span>sur " + plural(c.n, "trou") + " étiqueté" + (c.n > 1 ? "s" : "") + ". Tant que les cibles ne sont pas atteintes, le modèle demande et l'humain tranche ; même atteintes, il ne décide jamais seul.</span></div>");
    } else {
      $("#mo-kpis").innerHTML = kpi("Trous jugeables", nf(e.scores.length || e.n, 0), "", "Sans trou étiqueté à risque, les performances ne se mesurent pas encore.");
    }
    const tiles = [];
    if (c) tiles.push(["ROC · " + (e.type === "logistique" ? "scores hors pli" : "score d'écart"), "Part des défauts vus selon la part de trous sains signalés, pour tous les seuils.", "roc"]);
    if (c) tiles.push(["Coût selon le seuil", "Coût pour 1 000 trous : contrôles demandés, reprises au poste, défauts découverts en aval. Le point marque le seuil retenu" +
      (e.type === "logistique" ? " : le coût le plus bas sans dépasser le plafond de fausses alertes (trait clair au-delà)." : " par le budget d'alertes."), "cout"]);
    tiles.push(e.type === "logistique" ? ["Ce qui pèse dans la décision", "Coefficients de la régression (variables centrées-réduites) : à droite, ce qui pousse vers une vérification.", "poids"]
      : ["Score d'écart des trous", "Plus grand dépassement de la référence, en écarts types. La ligne marque le seuil d'alerte.", "distrib"]);
    tiles.push(["Ce que le poste aurait demandé", "Sur les " + nf(e.n, 0) + " trous de la base, pourquoi une vérification aurait été demandée.", "motifs"]);
    $("#mo-grid").innerHTML = tiles.map(([t, desc, id]) => '<div class="tile"><div class="head"><h3>' + esc(t) + '</h3></div><p class="desc">' + esc(desc) + '</p><div class="plot" id="mo-' + id + '"></div></div>').join("") +
      (c ? '<div class="tile full"><div class="head"><h3>Par essai</h3></div><p class="desc">Chaque essai est jugé par un modèle qui ne l\'a jamais vu (validation croisée).</p><div class="tablewrap"><table class="data static" id="mo-plis"></table></div></div>' : "");
    dessinerModele(e);
  }

  function dessinerModele(e) {
    const T = theme(), c = e.choix;
    const plot = (id, traces, L) => { const el = $("#mo-" + id); if (el) Plotly.react(el, traces, L, PCONF); };
    if (c && $("#mo-roc")) {
      const r = M.courbeROC(e.scores, e.ys);
      const L = baseLayout({ margin: { l: 52, r: 12, t: 8, b: 44 }, showlegend: false, hovermode: "closest" });
      L.xaxis = { ...L.xaxis, range: [0, 1], title: { text: "Trous sains signalés" }, tickformat: ".0%" };
      L.yaxis = { ...L.yaxis, range: [0, 1.02], title: { text: "Défauts vus" }, tickformat: ".0%" };
      plot("roc", [
        { type: "scatter", mode: "lines", x: [0, 1], y: [0, 1], line: { color: T.axis, dash: "dot", width: 1 }, hoverinfo: "skip" },
        { type: "scatter", mode: "lines", x: r.fpr, y: r.tpr, line: { color: T.series[0], width: 2.5, shape: "hv" }, hovertemplate: "%{x:.1%} de sains signalés · %{y:.0%} de défauts vus<extra></extra>" },
      ], L);
    }
    if (c && $("#mo-cout")) {
      const cand = [...new Set(e.scores.filter((s) => Number.isFinite(s) && (e.type !== "logistique" || s > 0)))].sort((x, y) => x - y);
      const pas = Math.max(1, Math.floor(cand.length / 150));
      const pts = cand.filter((_, i) => i % pas === 0).map((t) => M.metriques(e.scores, e.ys, t, e.opts.couts));
      const L = baseLayout({ margin: { l: 60, r: 12, t: 8, b: 44 }, hovermode: "x unified", showlegend: true, legend: { orientation: "h", y: 1.1 } });
      L.xaxis = { ...L.xaxis, title: { text: e.type === "logistique" ? "Seuil de probabilité" : "Seuil d'écart (σ)" }, type: e.type === "logistique" ? "log" : "linear" };
      L.yaxis = { ...L.yaxis, title: { text: "€ pour 1 000 trous" } };
      // au-delà du plafond de fausses alertes, le seuil n'est pas admissible (trait clair)
      const cap = e.type === "logistique" ? e.opts.faMax : Infinity;
      const ok = (p) => p.fa1000 <= cap;
      plot("cout", [
        { type: "scatter", mode: "lines", name: "Trop de fausses alertes", x: pts.map((p) => p.seuil), y: pts.map((p) => p.cout1000), line: { color: withAlpha(T.series[0], 0.35), width: 2 }, hoverinfo: "skip", showlegend: pts.some((p) => !ok(p)) },
        { type: "scatter", mode: "lines", name: "Avec le modèle", x: pts.map((p) => p.seuil), y: pts.map((p) => (ok(p) ? p.cout1000 : null)), line: { color: T.series[0], width: 2.5 }, connectgaps: false },
        { type: "scatter", mode: "lines", name: "Sans alerte", x: [pts[0]?.seuil, pts[pts.length - 1]?.seuil], y: [c.sansModele1000, c.sansModele1000], line: { color: T.muted, dash: "dot", width: 1.5 } },
        { type: "scatter", mode: "markers", name: "Seuil retenu", x: [c.seuil], y: [c.cout1000], marker: { color: T.critical, size: 10 } },
      ], L);
    }
    if ($("#mo-poids") && e.modele && e.modele.beta) {
      const noms = e.modele.noms.map(nomCarac), b = e.modele.beta.slice(1);
      const ordre = b.map((v, i) => i).sort((i, j) => Math.abs(b[i]) - Math.abs(b[j]));
      const L = baseLayout({ margin: { l: 170, r: 16, t: 8, b: 40 }, showlegend: false, hovermode: "closest" });
      L.xaxis = { ...L.xaxis, title: { text: "Coefficient" }, zeroline: true, zerolinecolor: T.axis };
      plot("poids", [{ type: "bar", orientation: "h", y: ordre.map((i) => noms[i]), x: ordre.map((i) => b[i]),
        marker: { color: ordre.map((i) => (b[i] > 0 ? T.critical : T.series[0])) }, hovertemplate: "%{y} : %{x:.2f}<extra></extra>" }], L);
    }
    if ($("#mo-distrib")) {
      const items = preparation(), m = e.modele;
      const jug = items.filter((it) => !it.interrompu.oui && it.nRef >= m.minN);
      const y = etiquettes(jug, $("#mo-source").value);
      const grp = (f) => jug.filter((it, i) => f(y[i])).map((it) => M.scoreEcart(it.x));
      const L = baseLayout({ margin: { l: 52, r: 12, t: 8, b: 44 }, barmode: "overlay", showlegend: true, legend: { orientation: "h", y: 1.1 } });
      L.xaxis = { ...L.xaxis, title: { text: "Plus grand dépassement (σ)" } };
      L.yaxis = { ...L.yaxis, title: { text: "Trous" } };
      L.shapes = [{ type: "line", x0: m.seuil, x1: m.seuil, yref: "paper", y0: 0, y1: 1, line: { color: T.critical, width: 2, dash: "dash" } }];
      const tr = [{ type: "histogram", name: "Sans défaut connu", x: grp((v) => v !== 1), marker: { color: T.series[0] }, opacity: 0.75, xbins: { size: 0.5 } }];
      const pos = grp((v) => v === 1);
      if (pos.length) tr.push({ type: "histogram", name: "À risque (étiquette)", x: pos, marker: { color: T.critical }, opacity: 0.85, xbins: { size: 0.5 } });
      plot("distrib", tr, L);
    }
    if ($("#mo-motifs")) {
      const ordre = ["aucune", "reference", "interrompu", "hors_domaine", "modele", "audit"].filter((k) => e.motifs[k]);
      const lib = { aucune: "Aucune vérification", ...M.MOTIFS };
      const L = baseLayout({ margin: { l: 240, r: 40, t: 8, b: 40 }, showlegend: false, hovermode: "closest" });
      L.xaxis = { ...L.xaxis, title: { text: "Trous" } };
      plot("motifs", [{ type: "bar", orientation: "h", y: ordre.map((k) => lib[k]), x: ordre.map((k) => e.motifs[k]),
        text: ordre.map((k) => nf((100 * e.motifs[k]) / e.n, 0) + " %"), textposition: "outside", cliponaxis: false,
        marker: { color: ordre.map((k) => (k === "aucune" ? T.series[0] : k === "audit" ? T.muted : T.critical)) }, hovertemplate: "%{y} : %{x} trous<extra></extra>" }], L);
    }
    if (c && $("#mo-plis")) {
      const g = new Map();
      e.scores.forEach((s, i) => {
        const k = e.groupes[i];
        if (!g.has(k)) g.set(k, { n: 0, pos: 0, tp: 0, fp: 0 });
        const o = g.get(k), al = s > c.seuil;
        o.n++; if (e.ys[i] === 1) { o.pos++; if (al) o.tp++; } else if (al) o.fp++;
      });
      const plis = e.res && e.res.cv ? new Map(e.res.cv.plis.map((p) => [p.groupe, p])) : new Map();
      $("#mo-plis").innerHTML = "<thead><tr><th>Essai (ou recette × tête)</th><th class=\"num\">Trous jugés</th><th class=\"num\">À risque</th><th class=\"num\">Vus</th><th class=\"num\">Fausses alertes</th><th>Remarque</th></tr></thead><tbody>" +
        [...g.entries()].sort((a, b) => b[1].n - a[1].n).map(([k, o]) =>
          "<tr><td>" + esc(k) + '</td><td class="num">' + o.n + '</td><td class="num">' + o.pos + '</td><td class="num">' + o.tp + '</td><td class="num">' + o.fp + "</td><td class=\"wrap\">" +
          (plis.get(k) && plis.get(k).degenere ? "modèle sans assez d'exemples à risque hors de cet essai : aucune alerte possible" : o.pos && !o.tp ? "défauts manqués" : "") + "</td></tr>").join("") + "</tbody>";
    }
  }

  // ---------------------------------------------------------------- démarrage
  majPerceuse();
  rendreCarte();
  setTab("poste");
})();
