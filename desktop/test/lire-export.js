// Lecteur d'export SETI-TEC (texte tabulé) pour les tests : parse(texte, nom, avecMesures)
// donne le même résumé que la lecture en base (champs e{n}_couple_moy_a…), la recette (table
// Program) et les mesures. Repris de l'ancien worker de app/index.html (avant le one-pager),
// qui lisait les fichiers déposés ou écrits par la perceuse. Évalué dans un bac à sable vm
// par modele.test.mjs.
function splitCells(line) {
  const c = line.split("\t");
  while (c.length && c[c.length - 1] === "") c.pop();
  return c;
}
function sections(text) {
  const out = new Map();
  let cur = null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.trimStart().startsWith("***")) {
      const first = line.split("\t")[0].trim();
      if (first.endsWith("***")) {
        cur = [];
        out.set(first.replace(/^[* ]+|[* ]+$/g, "").trim(), cur);
        continue;
      }
    }
    if (cur) cur.push(line);
  }
  return out;
}
function keyValues(lines) {
  const rows = (lines || []).map(splitCells);
  const out = {};
  let i = 0;
  while (i < rows.length) {
    const h = rows[i];
    if (!h.length) { i++; continue; }
    const v = rows[i + 1] || [];
    if (h.length === 1 && h[0].trim() === "Comment") { out.Comment = v.join("\t").trim(); i += 2; continue; }
    h.forEach((label, j) => { out[label.trim()] = j < v.length ? v[j].trim() : ""; });
    i += 2;
  }
  return out;
}
function table(lines) {
  const rows = (lines || []).map(splitCells).filter((r) => r.length);
  if (!rows.length) return { header: [], rows: [] };
  return { header: rows[0].map((h) => h.trim()), rows: rows.slice(1).map((r) => r.map((c) => c.trim())) };
}
function parse(text, fileName, withSamples) {
  const sec = sections(text);
  for (const s of ["General Infos", "Control Box Datas", "Datas"]) {
    if (!sec.has(s)) throw new Error("pas un export de cycle (section « " + s + " » absente)");
  }
  const g = keyValues(sec.get("General Infos"));
  const comma = (g["Decimal Separator separator"] || g["Decimal Separator"] || "").trim().toLowerCase().startsWith("comma");
  const num = (v) => {
    if (v == null) return null;
    let s = String(v).trim();
    if (comma) s = s.replaceAll(",", ".");
    if (s === "" || /^[-+]?(inf|nan)$/i.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };
  const txt = (v) => (v == null ? null : String(v).trim() || null);
  const d = /^(\d{4}-\d{2}-\d{2}):(\d{2}:\d{2}:\d{2})$/.exec((g.Date || "").trim());
  if (!d) throw new Error("date du cycle illisible : « " + (g.Date || "") + " »");
  const box = keyValues(sec.get("Control Box Datas"));
  const motor = keyValues(sec.get("Motor Datas"));
  const head = keyValues(sec.get("Head Datas"));
  const pset = keyValues(sec.get("Pset"));
  const res = keyValues(sec.get("Results"));
  const rate = num(g["Sample Rate (Hz)"]) || 100;
  const psetNb = num(pset["Pset Nb."]);
  const psetVer = num(pset.Version);
  const okRaw = (res["Cycle OK"] || "").trim().toLowerCase();
  const r = {
    source_file: fileName,
    started_at: d[1] + "T" + d[2],
    jour: d[1],
    heure: Number(d[2].slice(0, 2)),
    cycle_id: num(g["Drilling Cycle ID"]),
    origine: (g.Synthetic || "").trim().toLowerCase() === "true" ? "Synthétique" : "Réel",
    box_sn: txt(box["BOX SN"]),
    box_name: txt(box["BOX Name"]),
    firmware: txt(box["BOX Firmware Version"]),
    motor_name: txt(motor["Motor Name"]),
    head_name: txt(head["Head Name"]),
    head_uid: txt(head["Head TAG UID"]),
    head_type: txt(head["Head Type"]),
    head_global_counter: num(head["Head Global Counter"]),
    head_local_counter_1: num(head["Head Local Counter 1"]),
    head_local_counter_2: num(head["Head Local Counter 2"]),
    programme: psetNb == null ? null : "Pset " + psetNb + (psetVer == null ? "" : " v" + psetVer),
    pset_nb: psetNb == null ? null : "Pset " + psetNb,
    cycle_time_s: num(res["Cycle Time (s)"]),
    distance_mm: num(res["Distance (mm)"]),
    cycle_ok: ["true", "on", "yes", "1"].includes(okRaw) ? "OK" : ["false", "off", "no", "0"].includes(okRaw) ? "NOK" : null,
  };
  r.key = (r.box_sn || "?") + "|" + (r.cycle_id ?? fileName);

  const steps = table(sec.get("Step Results"));
  const col = (name) => steps.header.indexOf(name);
  let stopMax = null;
  for (const row of steps.rows) {
    const n = num(row[col("Step Number")]);
    if (n == null) continue;
    const p = "e" + n + "_";
    r[p + "duree_s"] = num(row[col("Duration (s)")]);
    r[p + "stop_code"] = num(row[col("Stop Code")]);
    r[p + "m1_max_a"] = num(row[col("M1 Max Amp")]);
    r[p + "m2_max_a"] = num(row[col("M2 Max Amp")]);
    r[p + "distance_m2"] = num(row[col("Distance M2")]);
    const sc = r[p + "stop_code"];
    if (sc != null && (stopMax == null || sc > stopMax)) stopMax = sc;
  }
  r.nb_etapes = steps.rows.length;

  const datas = sec.get("Datas");
  let h = 0;
  while (h < datas.length && !datas[h].trim()) h++;
  const header = (datas[h] || "").split("\t").map((s) => s.trim());
  const idx = (name) => header.indexOf(name);
  const I = {
    pos: idx("Position (mm)"), tq: idx("I Torque (A)"), th: idx("I Thrust (A)"),
    tqe: idx("I Torque Empty (A)"), the: idx("I Thrust Empty (A)"), step: idx("Step (nb)"),
    stop: idx("Stop code"), pw: idx("Torque Power (W)"), gap: idx("Gap Length (mm)"),
  };
  if (I.tq < 0 || I.th < 0) throw new Error("colonnes de mesure absentes");
  const lines = [];
  for (let i = h + 1; i < datas.length; i++) if (datas[i].trim()) lines.push(datas[i]);
  const n = lines.length;
  const keep = withSamples ? {} : null;
  if (keep) for (const k of Object.keys(I)) keep[k] = new Float32Array(n).fill(NaN);
  let tqMax = -Infinity, thMax = -Infinity, pwMax = -Infinity, posMax = -Infinity, posMin = Infinity, gapMax = -Infinity;
  let tqSum = 0, thSum = 0, netSum = 0, pwSum = 0, cnt = 0;
  const per = new Map();
  for (let i = 0; i < n; i++) {
    const c = lines[i].split("\t");
    const get = (j) => (j < 0 || j >= c.length ? null : num(c[j]));
    const tq = get(I.tq), th = get(I.th), tqe = get(I.tqe), pos = get(I.pos), pw = get(I.pw), gap = get(I.gap), st = get(I.step);
    if (keep) {
      keep.pos[i] = pos ?? NaN; keep.tq[i] = tq ?? NaN; keep.th[i] = th ?? NaN;
      keep.tqe[i] = tqe ?? NaN; keep.the[i] = get(I.the) ?? NaN; keep.step[i] = st ?? NaN;
      keep.stop[i] = get(I.stop) ?? NaN; keep.pw[i] = pw ?? NaN; keep.gap[i] = gap ?? NaN;
    }
    if (tq != null) { tqSum += tq; if (tq > tqMax) tqMax = tq; netSum += tq - (tqe || 0); }
    if (th != null) { thSum += th; if (th > thMax) thMax = th; }
    if (pw != null) { pwSum += pw; if (pw > pwMax) pwMax = pw; }
    if (pos != null) { if (pos > posMax) posMax = pos; if (pos < posMin) posMin = pos; }
    if (gap != null && gap > gapMax) gapMax = gap;
    cnt++;
    if (st != null && st > 0) {
      let a = per.get(st);
      if (!a) per.set(st, (a = { n: 0, tq: 0, th: 0, tqMax: -Infinity }));
      a.n++; a.tq += tq || 0; a.th += th || 0; if (tq != null && tq > a.tqMax) a.tqMax = tq;
    }
  }
  const fin = (v) => (Number.isFinite(v) ? Math.round(v * 1000) / 1000 : null);
  Object.assign(r, {
    nb_mesures: n,
    duree_mesures_s: fin(n / rate),
    couple_max_a: fin(tqMax), couple_moy_a: fin(cnt ? tqSum / cnt : NaN), couple_net_moy_a: fin(cnt ? netSum / cnt : NaN),
    poussee_max_a: fin(thMax), poussee_moy_a: fin(cnt ? thSum / cnt : NaN),
    puissance_max_w: fin(pwMax), energie_kj: fin(pwSum / rate / 1000),
    course_mm: fin(posMax - posMin), gap_max_mm: fin(gapMax), stop_code_max: stopMax,
  });
  for (const [st, a] of per) {
    r["e" + st + "_couple_moy_a"] = fin(a.tq / a.n);
    r["e" + st + "_poussee_moy_a"] = fin(a.th / a.n);
    r["e" + st + "_couple_max_a"] = fin(a.tqMax);
  }
  if (!withSamples) return { summary: r };
  const prog = table(sec.get("Program"));
  return {
    summary: r, rate, samples: keep, steps, program: prog,
    transfer: Object.values(keep).map((a) => a.buffer),
  };
}
