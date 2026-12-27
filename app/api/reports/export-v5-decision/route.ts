import { decisionMap } from "@/lib/report-map";
import { inside, restorationShare } from "@/lib/report-basin";
import {
  quality,
  qualityNote,
  reportParams,
  invalidPeriod,
  reportRows,
  readingTime,
  piezoSummary,
  rainSummary as rain,
} from "@/lib/report-hydro";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { Document, HeadingLevel, Packer, Paragraph } from "docx";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { requireApiRole } from "@/lib/auth-server";
import { ROLE_ADMIN, ROLE_DNH, ROLE_SUPER_ADMIN } from "@/lib/permissions";
import { loadHydroRows, loadOfficialStations, type HydroRow } from "@/lib/hydro-data";
import { stationMetaByCode, displayStationCode, type HydroModule } from "@/lib/network-registry";

type Hydro = "pluviometrie" | "piezometrie" | "limnimetrie";
const HYDRO: Hydro[] = ["pluviometrie", "piezometrie", "limnimetrie"];
const CFG: Record<Hydro, { value: string; unit: string; label: string }> = {
  pluviometrie: { value: "pluie_24h_mm", unit: "mm", label: "Rapport de suivi pluviométrique" },
  piezometrie: { value: "niveau_statique", unit: "m", label: "Rapport de suivi piézométrique" },
  limnimetrie: { value: "hauteur_eau", unit: "cm", label: "Rapport de suivi limnimétrique" },
};
const C = {
  navy: "#0B2545",
  blue: "#0877B9",
  cyan: "#37B6D4",
  purple: "#58369A",
  orange: "#D97706",
  green: "#1F9D63",
  red: "#C2413A",
  gray: "#5F6F82",
  line: "#D9E5EF",
};
const TREND = { strongRise: 10, rise: 5, stableLow: -5, decline: -10 };

const t = (v: any) => String(v ?? "").trim();
const n = (v: any): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const x = Number(String(v).replace(",", "."));
  return Number.isFinite(x) ? x : null;
};
const d = (v: any) => t(v).slice(0, 10);
const validDate = (v: any) => /^\d{4}-\d{2}-\d{2}$/.test(d(v));
const fmt = (v: any, digits = 2) => {
  const x = n(v);
  return x === null
    ? "Non renseigné"
    : x.toLocaleString("fr-FR", {
        useGrouping: false,
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      });
};
const signed = (v: any, digits = 2) => {
  const x = n(v);
  if (x === null) return "Non renseigné";
  return `${x > 0 ? "+" : ""}${x.toLocaleString("fr-FR", { useGrouping: false, minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
const gps = (r: any) => {
  const la = n(r.latitude),
    lo = n(r.longitude);
  return la !== null && lo !== null && la >= -90 && la <= 90 && lo >= -180 && lo <= 180;
};
const code = (m: Hydro, r: any) => {
  const raw = t(r.code_site || r.code_station || r.code_piezo);
  const meta = stationMetaByCode(m as HydroModule, raw);
  return meta ? displayStationCode(m as HydroModule, meta.code) : raw;
};
const hour = readingTime;
const normalize = (v: any) =>
  t(v)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

function splitParam(v: string) {
  return v
    .split(",")
    .map((x) => normalize(x))
    .filter((x) => x && x !== "all");
}
function territoryLabel(rows: any[], sp: URLSearchParams) {
  const selected = splitParam(sp.get("communes") || sp.get("commune") || "");
  if (selected.length)
    return (sp.get("communes") || sp.get("commune") || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)
      .join(" + ");
  const vals = [...new Set(rows.map((r) => t(r.commune)).filter(Boolean))];
  return vals.length === 1
    ? vals[0]
    : vals.length
      ? `${vals.length} communes sélectionnées`
      : "Territoire PTCS";
}
function trend(rate: number | null) {
  if (rate === null) return { label: "Tendance non calculable", kind: "neutral" };
  if (rate > TREND.strongRise) return { label: "Remontée marquée", kind: "good" };
  if (rate > TREND.rise) return { label: "Remontée", kind: "good" };
  if (rate >= TREND.stableLow) return { label: "Relativement stable", kind: "neutral" };
  if (rate >= TREND.decline) return { label: "Baisse", kind: "warn" };
  return { label: "Baisse marquée", kind: "bad" };
}
function piezo(rows: any[]) {
  const p = piezoSummary(rows);
  const stations = p.stations.map((s) => ({ ...s, tendance: trend(s.taux).label }));
  const eligible = stations.filter((s) => s.eligible);
  return {
    ...p,
    stations,
    avgComm: p.moyenneCommunes,
    tendance: trend(p.taux),
    down: eligible.filter((s) => s.taux < TREND.stableLow).length,
    stable: eligible.filter((s) => s.taux >= TREND.stableLow && s.taux <= TREND.rise).length,
    up: eligible.filter((s) => s.taux > TREND.rise).length,
  };
}
function limni(rows: any[]) {
  const usable = rows.filter((r) => r.__usable),
    by = new Map<string, any>(),
    daily = new Map<string, number[]>();
  for (const r of usable) {
    const k = code("limnimetrie", r),
      x = n(r.hauteur_eau);
    if (x === null) continue;
    const z = by.get(k) || {
      code: k,
      localite: t(r.nom_site || r.localite || r.village),
      commune: t(r.commune),
      coursEau: t(r.cours_eau || r.nom_cours_eau || r.nom_site || r.localite) || "Cours d’eau non renseigné",
      values: [],
      dates: [],
    };
    z.values.push(x);
    z.dates.push(d(r.date_observation));
    by.set(k, z);
    const a = daily.get(d(r.date_observation)) || [];
    a.push(x);
    daily.set(d(r.date_observation), a);
  }
  const stations = [...by.values()].map((z) => ({
      code: z.code,
      localite: z.localite,
      commune: z.commune,
      cours_eau: z.coursEau,
      moyenne: z.values.reduce((a: number, b: number) => a + b, 0) / z.values.length,
      minimum: Math.min(...z.values),
      maximum: Math.max(...z.values),
      mesures: z.values.length,
      derniere_date: [...z.dates].sort().pop(),
    })),
    all = stations.flatMap((s) => by.get(s.code)?.values || []);
  return {
    stations,
    moyenne: all.length ? all.reduce((a: number, b: number) => a + b, 0) / all.length : null,
    minimum: all.length ? Math.min(...all) : null,
    maximum: all.length ? Math.max(...all) : null,
    daily: [...daily]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, v]) => ({ label, value: v.reduce((a, b) => a + b, 0) / v.length })),
  };
}
function period(rows: any[], start: string, end: string) {
  const ds = rows
    .map((r) => d(r.date_observation))
    .filter(validDate)
    .sort();
  return `${start || ds[0] || "début disponible"} au ${end || ds.at(-1) || "fin disponible"}`;
}
function csv(rows: any[]) {
  if (!rows.length) return "Aucune donnée\n";
  const h = Object.keys(rows[0]),
    q = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [h.map(q).join(";"), ...rows.map((r) => h.map((k) => q(r[k])).join(";"))].join("\n");
}
function rgb(hex: string): [number, number, number] {
  const raw = hex.replace("#", "");
  const h =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`Couleur PDF invalide : ${hex}`);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
function fill(p: jsPDF, c: string) {
  p.setFillColor(...rgb(c));
}
function ink(p: jsPDF, c: string) {
  p.setTextColor(...rgb(c));
}
function stroke(p: jsPDF, c: string) {
  p.setDrawColor(...rgb(c));
}
function card(p: jsPDF, x: number, y: number, w: number, label: string, value: string, color: string) {
  fill(p, "#FFFFFF");
  stroke(p, C.line);
  p.roundedRect(x, y, w, 21, 3, 3, "FD");
  fill(p, color);
  p.roundedRect(x, y, 3, 21, 2, 2, "F");
  ink(p, C.gray);
  p.setFont("helvetica", "normal");
  p.setFontSize(5.6);
  p.text(label, x + 6, y + 6);
  ink(p, C.navy);
  p.setFont("helvetica", "bold");
  p.setFontSize(9);
  p.text(value, x + 6, y + 16);
}
function chart(
  p: jsPDF,
  title: string,
  items: { label: string; value: number }[],
  x: number,
  y: number,
  w: number,
  h: number,
  xLabel: string,
  yLabel: string,
  color: string,
) {
  const clean = items.filter((i) => Number.isFinite(i.value)).slice(0, 12);
  ink(p, C.navy);
  p.setFont("helvetica", "bold");
  p.setFontSize(7.5);
  p.text(title, x, y - 3);
  const min = Math.min(0, ...clean.map((i) => i.value)),
    max = Math.max(min < 0 ? 0 : 1, ...clean.map((i) => i.value)),
    left = x + 17,
    bottom = y + h - 13,
    zero = bottom + (min / (max - min)) * (h - 16);
  stroke(p, C.line);
  p.line(left, zero, x + w, zero);
  p.line(left, y + 3, left, bottom);
  for (let i = 0; i <= 4; i++) {
    const gy = bottom - (i * (h - 16)) / 4;
    stroke(p, "#E8EEF4");
    p.line(left, gy, x + w, gy);
    ink(p, C.gray);
    p.setFontSize(4);
    p.text(fmt(min + ((max - min) * i) / 4, 1), x + 1, gy + 1);
  }
  ink(p, C.gray);
  p.setFontSize(4.3);
  p.text(xLabel, x + w / 2 - 8, bottom + 8);
  p.text(yLabel, x, y + 4);
  if (!clean.length) {
    p.text("Aucune donnée exploitable", x + 20, y + 16);
    return;
  }
  const step = (w - 19) / clean.length;
  clean.forEach((it, i) => {
    const bh = (it.value / (max - min)) * (h - 16);
    fill(p, it.value >= 0 ? color : C.red);
    p.rect(left + i * step + 1, zero - Math.max(0, bh), Math.max(2, step * 0.65), Math.abs(bh), "F");
    ink(p, C.gray);
    p.setFontSize(3.7);
    p.text(it.label.slice(0, 12), left + i * step, bottom + 5, { maxWidth: step - 0.3 });
  });
}
function footer(p: jsPDF) {
  const pages = p.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    p.setPage(i);
    ink(p, C.gray);
    p.setFont("helvetica", "normal");
    p.setFontSize(4.5);
    p.text(
      `PSORE • PTCS – Enabel – DNH/DRHK • Production : ${new Date().toISOString().slice(0, 10)}`,
      12,
      204,
    );
    p.text(`Page ${i}/${pages}`, 270, 204);
  }
}
function decisionText(module: Hydro, pz: any, pl: any, lm: any, territory: string) {
  if (module === "piezometrie" && pz) {
    const ev =
        pz.evolution === null ? "non calculable" : `${signed(pz.evolution)} m (${signed(pz.taux, 1)} %)`,
      interp = pz.tendance.label.toLowerCase();
    return `Sur ${territory}, l’évolution moyenne du niveau statique est de ${ev}. La tendance observée est une ${interp}. ${pz.down} station(s) présentent une baisse, ${pz.stable} une situation relativement stable et ${pz.up} une remontée.`;
  }
  if (module === "pluviometrie" && pl)
    return `Sur ${territory}, la pluie moyenne par relevé est de ${fmt(pl.average)} mm, pour un cumul moyen par station de ${fmt(pl.total)} mm et ${pl.rainyDays} jour(s) pluvieux. Le maximum journalier observé atteint ${fmt(pl.max)} mm.`;
  if (module === "limnimetrie" && lm)
    return `Sur ${territory}, le niveau moyen observé est de ${fmt(lm.moyenne)} cm, avec un minimum de ${fmt(lm.minimum)} cm et un maximum de ${fmt(lm.maximum)} cm. Les valeurs décrivent la situation au droit des stations suivies.`;
  return "Aucune synthèse disponible.";
}
function tablePage(p: jsPDF, title: string, headers: string[], rows: any[][]) {
  p.addPage("a4", "landscape");
  fill(p, C.navy);
  p.rect(0, 0, 297, 22, "F");
  ink(p, "#FFFFFF");
  p.setFont("helvetica", "bold");
  p.setFontSize(12);
  p.text(title, 12, 13);
  let y = 31;
  const colW = 273 / headers.length;
  fill(p, "#EEF4F8");
  p.rect(12, y - 6, 273, 8, "F");
  ink(p, C.navy);
  p.setFontSize(5.2);
  headers.forEach((h, i) => p.text(h.slice(0, 25), 13 + i * colW, y));
  y += 7;
  p.setFont("helvetica", "normal");
  for (const row of rows.slice(0, 26)) {
    ink(p, C.gray);
    p.setFontSize(4.8);
    row.forEach((v, i) => p.text(t(v).slice(0, 28), 13 + i * colW, y));
    y += 6;
    if (y > 195) break;
  }
}
async function hydroPdf(module: Hydro, rows: any[], start: string, end: string, sp: URLSearchParams) {
  const p = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" }),
    pz = module === "piezometrie" ? piezo(rows) : null,
    pl = module === "pluviometrie" ? rain(rows) : null,
    lm = module === "limnimetrie" ? limni(rows) : null,
    per = period(rows, start, end),
    territory = territoryLabel(rows, sp),
    communes = (sp.get("communes") || sp.get("commune") || "")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
    basemap = sp.get("basemap") || "osm",
    official =
      reportRows(
        await loadOfficialStations(module),
        new URLSearchParams([...sp].filter(([k]) => k !== "start" && k !== "end" && k !== "alerte")),
      ).length || new Set(rows.map((r) => code(module, r))).size;
  fill(p, C.navy);
  p.rect(0, 0, 297, 27, "F");
  ink(p, "#FFFFFF");
  p.setFont("helvetica", "bold");
  p.setFontSize(15);
  p.text(`PSORE — ${CFG[module].label}`, 12, 11);
  p.setFont("helvetica", "normal");
  p.setFontSize(6.5);
  p.text(`Territoire : ${territory} • Période : ${per}`, 12, 19);
  if (pz) {
    card(p, 12, 33, 50, "Niveau moyen", `${fmt(pz.niveauMoyen)} m`, C.blue);
    card(p, 66, 33, 58, "Évolution moyenne", `${signed(pz.evolution)} m (${signed(pz.taux, 1)} %)`, C.cyan);
    card(p, 128, 33, 48, "Moyenne communes", `${signed(pz.moyenneCommunes, 1)} %`, C.green);
    card(p, 180, 33, 48, "Taux global pondéré", `${signed(pz.taux, 1)} %`, C.purple);
    card(
      p,
      232,
      33,
      53,
      "Tendance",
      pz.tendance.label,
      pz.tendance.kind === "bad" ? C.red : pz.tendance.kind === "warn" ? C.orange : C.green,
    );
    chart(
      p,
      "Évolution du niveau par commune",
      pz.communes.map((x: any) => ({ label: x.commune, value: x.evolution || 0 })),
      12,
      68,
      132,
      63,
      "Commune",
      "Évolution (m)",
      C.cyan,
    );
    chart(
      p,
      "Taux d’évolution par commune",
      pz.communes.filter((x) => x.taux !== null).map((x) => ({ label: x.commune, value: x.taux })),
      151,
      68,
      134,
      63,
      "Commune",
      "Taux (%)",
      C.green,
    );
  }
  if (pl) {
    card(p, 12, 33, 50, "Pluie moyenne", `${fmt(pl.average)} mm`, C.blue);
    card(p, 66, 33, 50, "Cumul moyen/station", `${fmt(pl.total)} mm`, C.green);
    card(p, 120, 33, 50, "Jours pluvieux", String(pl.rainyDays), C.purple);
    card(p, 174, 33, 50, "Maximum journalier", `${fmt(pl.max)} mm`, C.orange);
    card(p, 228, 33, 57, "Minimum journalier", `${fmt(pl.min)} mm`, C.cyan);
    chart(
      p,
      "Cumul mensuel moyen par station",
      pl.monthly,
      12,
      68,
      132,
      63,
      "Mois",
      "Précipitations (mm)",
      C.blue,
    );
    chart(p, "Cumul médian par commune", pl.communes, 151, 68, 134, 63, "Commune", "Cumul (mm)", C.green);
  }
  if (lm) {
    card(p, 12, 33, 50, "Niveau moyen", `${fmt(lm.moyenne)} cm`, C.blue);
    card(p, 66, 33, 50, "Minimum", `${fmt(lm.minimum)} cm`, C.cyan);
    card(p, 120, 33, 50, "Maximum", `${fmt(lm.maximum)} cm`, C.orange);
    card(p, 174, 33, 50, "Stations suivies", String(lm.stations.length), C.purple);
    card(
      p,
      228,
      33,
      57,
      "Dernière situation",
      lm.stations
        .map((s: any) => s.derniere_date)
        .filter(Boolean)
        .sort()
        .at(-1) || "Non renseigné",
      C.green,
    );
    chart(
      p,
      "Évolution temporelle — niveau moyen réseau",
      lm.daily,
      12,
      68,
      132,
      63,
      "Date",
      "Niveau (cm)",
      C.cyan,
    );
    chart(
      p,
      "Niveau moyen par station",
      lm.stations.map((x: any) => ({ label: x.code, value: x.moyenne })),
      151,
      68,
      134,
      63,
      "Station",
      "Niveau (cm)",
      C.purple,
    );
  }
  await decisionMap(p, rows, module, communes, basemap, 151, 142, 134, 53, official);
  ink(p, C.navy);
  p.setFont("helvetica", "bold");
  p.setFontSize(7.5);
  p.text("À retenir pour la décision", 12, 143);
  ink(p, C.gray);
  p.setFont("helvetica", "normal");
  p.setFontSize(5.8);
  const lines = p.splitTextToSize(decisionText(module, pz, pl, lm, territory), 128);
  p.text(lines, 12, 151);
  if (pz)
    tablePage(
      p,
      "Détail par station — piézométrie",
      [
        "Station",
        "Localité",
        "Commune",
        "Niveau initial",
        "Niveau final",
        "Évolution (m)",
        "Évolution (%)",
        "Tendance",
      ],
      pz.stations.map((s: any) => [
        s.code,
        s.localite,
        s.commune,
        fmt(s.initial),
        fmt(s.final),
        signed(s.evolution),
        signed(s.taux, 1),
        s.tendance,
      ]),
    );
  if (pl)
    tablePage(
      p,
      "Détail par station — pluviométrie",
      [
        "Station",
        "Localité",
        "Commune",
        "Cumul (mm)",
        "Moyenne (mm)",
        "Maximum (mm)",
        "Jours pluvieux",
        "Jours observés",
      ],
      pl.stations.map((s: any) => [
        s.code,
        s.localite,
        s.commune,
        fmt(s.cumul),
        fmt(s.moyenne),
        fmt(s.max),
        s.jours_pluvieux,
        s.jours_observes,
      ]),
    );
  if (lm)
    tablePage(
      p,
      "Détail par station — limnimétrie",
      [
        "Station",
        "Localité",
        "Commune",
        "Cours d’eau",
        "Moyenne (cm)",
        "Minimum",
        "Maximum",
        "Dernière date",
      ],
      lm.stations.map((s: any) => [
        s.code,
        s.localite,
        s.commune,
        s.cours_eau,
        fmt(s.moyenne),
        fmt(s.minimum),
        fmt(s.maximum),
        s.derniere_date,
      ]),
    );
  footer(p);
  return p.output("arraybuffer");
}
function analyticRows(module: Hydro, rows: any[]) {
  return rows
    .filter((r) => r.__usable)
    .map((r) => ({
      Station: code(module, r),
      Localité: t(r.nom_site || r.localite || r.village),
      Commune: t(r.commune),
      Date: d(r.date_observation),
      Heure: hour(r),
      Valeur: n(r[CFG[module].value]),
      Unité: CFG[module].unit,
      ...(module === "limnimetrie"
        ? { "Cours d’eau": t(r.cours_eau || r.nom_cours_eau || r.nom_site || r.localite) }
        : {}),
    }));
}
async function hydroDocx(module: Hydro, rows: any[], start: string, end: string, sp: URLSearchParams) {
  const pz = module === "piezometrie" ? piezo(rows) : null,
    pl = module === "pluviometrie" ? rain(rows) : null,
    lm = module === "limnimetrie" ? limni(rows) : null,
    territory = territoryLabel(rows, sp),
    children: Paragraph[] = [
      new Paragraph({ text: `PSORE — ${CFG[module].label}`, heading: HeadingLevel.TITLE }),
      new Paragraph(`Territoire : ${territory}`),
      new Paragraph(`Période : ${period(rows, start, end)}`),
      new Paragraph({ text: "À retenir pour la décision", heading: HeadingLevel.HEADING_1 }),
      new Paragraph(decisionText(module, pz, pl, lm, territory)),
    ];
  if (pz) {
    children.push(
      new Paragraph(
        `Niveau moyen : ${fmt(pz.niveauMoyen)} m · évolution moyenne : ${signed(pz.evolution)} m (${signed(pz.taux, 1)} %) · moyenne communes : ${signed(pz.moyenneCommunes, 1)} % · taux global pondéré : ${signed(pz.taux, 1)} % · tendance : ${pz.tendance.label}.`,
      ),
      new Paragraph({ text: "Analyse par commune", heading: HeadingLevel.HEADING_1 }),
    );
    for (const x of pz.communes)
      children.push(
        new Paragraph(`• ${x.commune} : évolution ${signed(x.evolution)} m · ${signed(x.taux, 1)} %.`),
      );
  }
  if (pl)
    children.push(
      new Paragraph(
        `Pluie moyenne : ${fmt(pl.average)} mm · cumul moyen par station : ${fmt(pl.total)} mm · jours pluvieux : ${pl.rainyDays} · maximum journalier : ${fmt(pl.max)} mm.`,
      ),
    );
  if (lm)
    children.push(
      new Paragraph(
        `Niveau moyen : ${fmt(lm.moyenne)} cm · minimum : ${fmt(lm.minimum)} cm · maximum : ${fmt(lm.maximum)} cm.`,
      ),
    );
  return Packer.toBuffer(new Document({ sections: [{ children }] }));
}
function workbook(module: Hydro, rows: any[], sp: URLSearchParams) {
  const wb = XLSX.utils.book_new(),
    pz = module === "piezometrie" ? piezo(rows) : null,
    pl = module === "pluviometrie" ? rain(rows) : null,
    lm = module === "limnimetrie" ? limni(rows) : null,
    summary: any[] = [];
  if (pz)
    summary.push(
      { Indicateur: "Niveau moyen (m)", Valeur: pz.niveauMoyen },
      { Indicateur: "Évolution moyenne (m)", Valeur: pz.evolution },
      { Indicateur: "Évolution moyenne (%)", Valeur: pz.taux },
      { Indicateur: "Moyenne communes (%)", Valeur: pz.moyenneCommunes },
      { Indicateur: "Taux global pondéré (%)", Valeur: pz.taux },
      { Indicateur: "Tendance", Valeur: pz.tendance.label },
    );
  if (pl)
    summary.push(
      { Indicateur: "Pluie moyenne (mm)", Valeur: pl.average },
      { Indicateur: "Cumul moyen par station (mm)", Valeur: pl.total },
      { Indicateur: "Jours pluvieux", Valeur: pl.rainyDays },
      { Indicateur: "Maximum journalier (mm)", Valeur: pl.max },
    );
  if (lm)
    summary.push(
      { Indicateur: "Niveau moyen (cm)", Valeur: lm.moyenne },
      { Indicateur: "Minimum (cm)", Valeur: lm.minimum },
      { Indicateur: "Maximum (cm)", Valeur: lm.maximum },
      { Indicateur: "Stations suivies", Valeur: lm.stations.length },
    );
  summary.push({ Indicateur: "Contrôle des relevés filtrés", Valeur: qualityNote(rows) });
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), "Synthèse décisionnelle");
  if (pz) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pz.communes), "Communes");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pz.stations), "Stations");
  }
  if (pl) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pl.monthly), "Pluie mensuelle");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pl.stations), "Stations");
  }
  if (lm) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lm.stations), "Stations");
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(analyticRows(module, rows)),
    "Données analytiques",
  );
  return XLSX.write(wb, { type: "array", bookType: "xlsx" });
}
function subBasinFeature(id: string) {
  const fc: any = JSON.parse(
    readFileSync(join(process.cwd(), "public/data/decisionnel/sous_bassins_data.json"), "utf8"),
  );
  const f = (fc.features || []).find(
    (x: any) => String(x?.properties?.HydroID ?? x?.properties?.OBJECTID) === String(id),
  );
  if (!f) throw new RangeError(`Sous-bassin SB-${id} introuvable`);
  return f;
}
async function integrated(id: string, start: string, end: string, sp: URLSearchParams) {
  const feature = subBasinFeature(id),
    rest: any = JSON.parse(
      readFileSync(join(process.cwd(), "public/data/decisionnel/restaurations_data.json"), "utf8"),
    ),
    wanted = splitParam(sp.get("communes") || sp.get("commune") || "");
  let rr = (rest.features || []).flatMap((r: any) => {
    const share = restorationShare(r.geometry, feature.geometry);
    if (!share) return [];
    return [
      {
        area: (n(r.properties?.Surf_ha) || 0) * share,
        technology:
          t(r.properties?.["Méthode de"]) || t(r.properties?.["MÃ©thode d"]) || "Technologie non renseignée",
        commune:
          t(r.properties?.commune_2 || r.properties?.Commune || r.properties?.commune) || "Non renseignée",
      },
    ];
  });
  if (wanted.length) rr = rr.filter((r: any) => wanted.includes(normalize(r.commune)));
  const modules: any = {};
  for (const m of HYDRO) {
    const l = await loadHydroRows(m);
    if (l.error) throw new Error(l.error);
    let raw = l.rows.filter(
      (r: any) => gps(r) && inside([n(r.longitude)!, n(r.latitude)!], feature.geometry),
    );
    raw = reportRows(raw, sp);
    modules[m] = quality(raw, m);
  }
  const pz = piezo(modules.piezometrie),
    pl = rain(modules.pluviometrie),
    lm = limni(modules.limnimetrie),
    tech = new Map<string, any>();
  for (const r of rr) {
    const z = tech.get(r.technology) || { technology: r.technology, sites: 0, area: 0 };
    z.sites++;
    z.area += r.area;
    tech.set(r.technology, z);
  }
  const basinHa = Math.abs(n(feature.properties?.Shape_Area) || 0) / 10000,
    restoredHa = rr.reduce((a: number, r: any) => a + r.area, 0);
  return {
    id,
    feature,
    modules,
    pz,
    pl,
    lm,
    basinHa,
    restoredHa,
    density: basinHa ? (restoredHa / basinHa) * 100 : 0,
    sites: rr.length,
    technologies: [...tech.values()].sort((a, b) => b.area - a.area),
    territory: wanted.length
      ? (sp.get("communes") || sp.get("commune") || "").split(",").join(" + ")
      : `Sous-bassin SB-${id}`,
  };
}
function integratedDecision(x: any) {
  const parts = [
    "Surface restaurée estimée : " +
      fmt(x.restoredHa) +
      " ha, soit " +
      fmt(x.density) +
      " % du sous-bassin entier.",
    x.pz.evolution == null
      ? "Évolution de la nappe non calculable."
      : "Évolution pondérée de la nappe : " +
        signed(x.pz.evolution) +
        " m. " +
        (x.pz.taux == null
          ? "Taux non calculable."
          : "Taux pondéré : " +
            signed(x.pz.taux, 1) +
            " %. Moyenne des taux communaux : " +
            signed(x.pz.moyenneCommunes, 1) +
            " %."),
    x.pl.average == null
      ? "Aucune pluie exploitable sur la période."
      : "Pluie moyenne par relevé : " +
        fmt(x.pl.average) +
        " mm. Cumul moyen par station : " +
        fmt(x.pl.total) +
        " mm. Jours pluvieux : " +
        x.pl.rainyDays +
        ".",
    x.lm.moyenne == null
      ? "Aucune lecture limnimétrique exploitable."
      : "Niveau moyen au droit des stations limnimétriques : " + fmt(x.lm.moyenne) + " cm.",
  ];
  return parts.join(" ");
}
async function subPdf(x: any, start: string, end: string, sp: URLSearchParams) {
  const p = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" }),
    per = period(Object.values(x.modules).flat() as any[], start, end);
  fill(p, C.navy);
  p.rect(0, 0, 297, 27, "F");
  ink(p, "#FFFFFF");
  p.setFont("helvetica", "bold");
  p.setFontSize(15);
  p.text(`PSORE — Rapport intégré du sous-bassin SB-${x.id}`, 12, 11);
  p.setFont("helvetica", "normal");
  p.setFontSize(6.5);
  p.text(`Périmètre : ${x.territory} • Période : ${per}`, 12, 19);
  card(p, 12, 33, 38, "Surface", `${fmt(x.basinHa)} ha`, C.blue);
  card(p, 53, 33, 38, "Restaurée", `${fmt(x.restoredHa)} ha`, C.green);
  card(p, 94, 33, 38, "Taux restauration", `${fmt(x.density)} %`, C.orange);
  card(p, 135, 33, 38, "Sites restaurés", String(x.sites), C.purple);
  card(
    p,
    176,
    33,
    53,
    "Évolution nappe",
    x.pz.evolution == null
      ? "Non calculable"
      : x.pz.taux == null
        ? signed(x.pz.evolution) + " m"
        : `${signed(x.pz.evolution)} m (${signed(x.pz.taux, 1)} %)`,
    C.cyan,
  );
  card(
    p,
    232,
    33,
    53,
    "Cumul moyen/station",
    x.pl.total == null ? "Non renseigné" : `${fmt(x.pl.total)} mm`,
    C.blue,
  );
  chart(
    p,
    "Évolution piézométrique par commune",
    x.pz.communes.map((q: any) => ({ label: q.commune, value: q.evolution || 0 })),
    12,
    68,
    132,
    62,
    "Commune",
    "Évolution (m)",
    C.cyan,
  );
  chart(
    p,
    x.technologies.length > 12
      ? "Surface restaurée (12 premières technologies)"
      : "Surface restaurée par technologie",
    x.technologies.map((q: any) => ({ label: q.technology, value: q.area })),
    151,
    68,
    134,
    62,
    "Technologie",
    "Superficie (ha)",
    C.green,
  );
  ink(p, C.navy);
  p.setFont("helvetica", "bold");
  p.setFontSize(7.5);
  p.text("À retenir pour la décision", 12, 143);
  ink(p, C.gray);
  p.setFont("helvetica", "normal");
  p.setFontSize(7);
  p.text(p.splitTextToSize(integratedDecision(x), 130), 12, 151);
  p.setFontSize(6);
  const labels = { piezometrie: "Nappe", pluviometrie: "Pluie", limnimetrie: "Cours d'eau" };
  HYDRO.forEach((m, i) => p.text(labels[m] + " - " + qualityNote(x.modules[m]), 12, 182 + i * 5));
  const all = HYDRO.flatMap((module) =>
    x.modules[module].filter((r: any) => r.__usable !== false).map((r: any) => ({ ...r, __module: module })),
  );
  await decisionMap(
    p,
    all,
    "piezometrie",
    (sp.get("communes") || "").split(",").filter(Boolean),
    sp.get("basemap") || "osm",
    151,
    142,
    134,
    53,
    new Set(x.modules.piezometrie.map((r: any) => code("piezometrie", r))).size,
    x.feature,
  );
  footer(p);
  return p.output("arraybuffer");
}

export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, [ROLE_DNH, ROLE_ADMIN, ROLE_SUPER_ADMIN]);
  if ("response" in auth) return auth.response;
  const sp = reportParams(req.nextUrl.searchParams);
  if (invalidPeriod(sp)) return NextResponse.json({ error: "Période invalide" }, { status: 400 });
  const reportModule = (sp.get("module") || "pluviometrie") as Hydro | "sous_bassin",
    format = (sp.get("format") || "pdf").toLowerCase(),
    start = sp.get("start") || "",
    end = sp.get("end") || "";
  if (!["pdf", "docx", "xlsx", "csv"].includes(format))
    return NextResponse.json({ error: "Format invalide" }, { status: 400 });
  try {
    if (reportModule === "sous_bassin") {
      if (![ROLE_ADMIN, ROLE_SUPER_ADMIN].includes(auth.ctx.role))
        return NextResponse.json({ error: "Accès non autorisé" }, { status: 403 });
      const id = sp.get("sb");
      if (!id)
        return NextResponse.json({ ok: false, error: "Identifiant de sous-bassin requis" }, { status: 400 });
      const x = await integrated(id, start, end, sp);
      if (format === "pdf")
        return new Response(await subPdf(x, start, end, sp), {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="psore_SB-${id}_rapport-decisionnel.pdf"`,
          },
        });
      const summary = [
        {
          Sous_bassin: `SB-${id}`,
          Territoire: x.territory,
          Periode: period(Object.values(x.modules).flat() as any[], start, end),
          Surface_ha: x.basinHa,
          Surface_restauree_ha: x.restoredHa,
          Taux_restauration_pct: x.density,
          Sites_restaures: x.sites,
          Evolution_nappe_m: x.pz.evolution,
          Evolution_nappe_pct: x.pz.taux,
          Moyenne_taux_communaux_pct: x.pz.moyenneCommunes,
          Qualite_piezo: qualityNote(x.modules.piezometrie),
          Qualite_pluie: qualityNote(x.modules.pluviometrie),
          Qualite_limni: qualityNote(x.modules.limnimetrie),
          Tendance: x.pz.tendance.label,
          Pluie_moyenne_mm: x.pl.average,
          Cumul_moyen_par_station_mm: x.pl.total,
          Jours_pluvieux: x.pl.rainyDays,
          Niveau_moyen_cours_eau_cm: x.lm.moyenne,
          A_retenir: integratedDecision(x),
        },
      ];
      if (format === "csv")
        return new Response(csv(summary), {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="psore_SB-${id}_decision.csv"`,
          },
        });
      if (format === "docx") {
        const children = [
          new Paragraph({
            text: `PSORE — Rapport intégré du sous-bassin SB-${id}`,
            heading: HeadingLevel.TITLE,
          }),
          new Paragraph(`Périmètre : ${x.territory} · Période : ${summary[0].Periode}`),
          new Paragraph({ text: "À retenir pour la décision", heading: HeadingLevel.HEADING_1 }),
          new Paragraph(integratedDecision(x)),
          new Paragraph({ text: "Restauration par technique", heading: HeadingLevel.HEADING_2 }),
          ...(x.technologies.length
            ? x.technologies.map(
                (r: any) =>
                  new Paragraph(`${r.technology} · ${r.sites} site(s) · ${fmt(r.area)} ha dans le périmètre`),
              )
            : [new Paragraph("Aucune intervention recensée dans le périmètre.")]),
          new Paragraph({ text: "Évolution de la nappe par commune", heading: HeadingLevel.HEADING_2 }),
          ...(x.pz.communes.length
            ? x.pz.communes.map(
                (c) =>
                  new Paragraph(
                    `${c.commune} · ${c.stations} station(s) · ${c.mesures} relevés · ${signed(c.evolution)} m · ${c.taux == null ? "taux non calculable" : signed(c.taux, 1) + " %"}`,
                  ),
              )
            : [new Paragraph("Aucune station ne dispose de deux mesures exploitables.")]),
          new Paragraph({ text: "Pluviométrie par station", heading: HeadingLevel.HEADING_2 }),
          ...x.pl.stations.map(
            (s) =>
              new Paragraph(
                `${s.code} · ${s.localite} · ${fmt(s.cumul)} mm sur ${s.jours_observes} jour(s) observé(s)`,
              ),
          ),
          new Paragraph({
            text: "Niveau du cours d’eau au droit de chaque station",
            heading: HeadingLevel.HEADING_2,
          }),
          ...x.lm.stations.map(
            (s) =>
              new Paragraph(
                `${s.code} · ${s.cours_eau} · moyenne de ${fmt(s.moyenne)} cm sur ${s.mesures} lecture(s)`,
              ),
          ),
          new Paragraph({ text: "Contrôle des relevés dans le périmètre", heading: HeadingLevel.HEADING_2 }),
          new Paragraph("Piézométrie · " + qualityNote(x.modules.piezometrie)),
          new Paragraph("Pluviométrie · " + qualityNote(x.modules.pluviometrie)),
          new Paragraph("Limnimétrie · " + qualityNote(x.modules.limnimetrie)),
        ];
        return new Response(
          new Uint8Array(await Packer.toBuffer(new Document({ sections: [{ children }] }))),
          {
            headers: {
              "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              "Content-Disposition": `attachment; filename="psore_SB-${id}_rapport-decisionnel.docx"`,
            },
          },
        );
      }
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summary), "Synthèse");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(x.technologies), "Restauration");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(x.pz.stations), "Piézométrie");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(x.pl.stations), "Pluviométrie");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(x.lm.stations), "Limnimétrie");
      return new Response(XLSX.write(wb, { type: "array", bookType: "xlsx" }), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="psore_SB-${id}_rapport-decisionnel.xlsx"`,
        },
      });
    }
    if (!HYDRO.includes(reportModule as Hydro))
      return NextResponse.json({ ok: false, error: "Module invalide" }, { status: 400 });
    const loaded = await loadHydroRows(reportModule as Hydro);
    if (loaded.error) throw new Error(loaded.error);
    const raw = reportRows(loaded.rows, sp);
    const rows = quality(raw, reportModule as Hydro);
    if (format === "pdf")
      return new Response(await hydroPdf(reportModule as Hydro, rows, start, end, sp), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="psore_${reportModule}_rapport-decisionnel.pdf"`,
        },
      });
    if (format === "docx")
      return new Response(new Uint8Array(await hydroDocx(reportModule as Hydro, rows, start, end, sp)), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "Content-Disposition": `attachment; filename="psore_${reportModule}_rapport-decisionnel.docx"`,
        },
      });
    if (format === "xlsx")
      return new Response(workbook(reportModule as Hydro, rows, sp), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="psore_${reportModule}_rapport-decisionnel.xlsx"`,
        },
      });
    return new Response(csv(analyticRows(reportModule as Hydro, rows)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="psore_${reportModule}_analytique.csv"`,
      },
    });
  } catch (e: any) {
    if (e instanceof RangeError && e.message.startsWith("Sous-bassin"))
      return NextResponse.json({ error: e.message }, { status: 404 });
    console.error("PSORE decision export V5", e);
    return NextResponse.json(
      { ok: false, error: e?.message || "Génération du rapport impossible" },
      { status: 500 },
    );
  }
}
