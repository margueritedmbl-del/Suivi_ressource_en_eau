import {
  quality,
  reportRows,
  reportParams,
  invalidPeriod,
  readingTime,
  piezoSummary,
  rainSummary as rain,
} from "@/lib/report-hydro";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { GET as pro } from "../export-v5-pro/route";
import * as XLSX from "xlsx";

import { GET as integratedReport } from "../export-v5-decision/route";
import { requireApiRole } from "@/lib/auth-server";
import { ROLE_DNH, ROLE_ADMIN, ROLE_SUPER_ADMIN } from "@/lib/permissions";
import { loadHydroRows } from "@/lib/hydro-data";
import { stationMetaByCode, displayStationCode, type HydroModule } from "@/lib/network-registry";

type Hydro = "pluviometrie" | "piezometrie" | "limnimetrie";
const HYDRO: Hydro[] = ["pluviometrie", "piezometrie", "limnimetrie"];
const CFG: Record<Hydro, any> = {
  pluviometrie: { value: "pluie_24h_mm", unit: "mm", label: "Précipitations journalières" },
  piezometrie: { value: "niveau_statique", unit: "m", label: "Profondeur du niveau statique" },
  limnimetrie: { value: "hauteur_eau", unit: "cm", label: "Hauteur d’eau du cours d’eau" },
};
const txt = (v: any) => String(v ?? "").trim();
const num = (v: any) => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};
const date = (v: any) => txt(v).slice(0, 10);
const code = (m: Hydro, r: any) => {
  const c = txt(r.code_site || r.code_station || r.code_piezo);
  const meta = stationMetaByCode(m as HydroModule, c);
  return meta ? displayStationCode(m as HydroModule, meta.code) : c;
};
const hour = readingTime;
function qa(rows: any[]) {
  return {
    total: rows.length,
    valid: rows.filter((r) => r.__status === "Validée").length,
    rejected: rows.filter((r) => r.__status === "Rejetée").length,
    verify: rows.filter((r) => r.__status === "À vérifier").length,
    duplicates: rows.filter((r) => r.__duplicate).length,
    atypical: rows.filter((r) => r.__atypical).length,
    future: rows.filter((r) => r.__future).length,
    gps: rows.filter((r) => r.__gpsBad).length,
  };
}
function piezo(rows: any[]) {
  const p = piezoSummary(rows);
  return {
    deltaCommunes: p.deltaCommunes,
    rateCommunes: p.moyenneCommunes,
    rateStations: p.taux,
    deltaStations: p.evolution,
    communes: p.communes.map((c) => ({ ...c, observations: c.mesures, delta: c.evolution, rate: c.taux })),
  };
}
function limni(rows: any[]) {
  const by = new Map<string, any>();
  for (const r of rows.filter((x) => x.__status === "Validée")) {
    const c = code("limnimetrie", r),
      z = by.get(c) || {
        code: c,
        coursEau:
          txt(r.cours_eau || r.nom_cours_eau || r.nom_site || r.localite) || "Cours d’eau non renseigné",
        commune: txt(r.commune),
        values: [] as number[],
      };
    const v = num(r.hauteur_eau);
    if (v !== null) z.values.push(v);
    if (txt(r.cours_eau || r.nom_cours_eau || r.nom_site))
      z.coursEau = txt(r.cours_eau || r.nom_cours_eau || r.nom_site);
    by.set(c, z);
  }
  return Array.from(by.values()).map((z) => ({
    ...z,
    moyenne: z.values.length ? z.values.reduce((a: number, b: number) => a + b, 0) / z.values.length : null,
    mesures: z.values.length,
  }));
}
function csv(rows: any[]) {
  if (!rows.length) return "Aucune donnée\n";
  const h = Object.keys(rows[0]),
    q = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [h.map(q).join(";"), ...rows.map((r) => h.map((k) => q(r[k])).join(";"))].join("\n");
}
export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, [ROLE_DNH, ROLE_ADMIN, ROLE_SUPER_ADMIN]);
  if ("response" in auth) return auth.response;
  const sp = reportParams(req.nextUrl.searchParams);
  if (invalidPeriod(sp)) return NextResponse.json({ error: "Période invalide" }, { status: 400 });
  const m = sp.get("module") || "pluviometrie",
    format = (sp.get("format") || "pdf").toLowerCase(),
    start = sp.get("start") || "",
    end = sp.get("end") || "";
  try {
    if (m === "sous_bassin") return integratedReport(req);
    if (format === "pdf" || format === "docx") return pro(req);
    if (!HYDRO.includes(m as Hydro))
      return NextResponse.json({ ok: false, error: "Module invalide" }, { status: 400 });
    const h = m as Hydro,
      l = await loadHydroRows(h);
    if (l.error) throw new Error(l.error);
    const raw = reportRows(l.rows, sp);
    const qrows = quality(raw, h),
      q = qa(qrows);
    const pz = h === "piezometrie" ? piezo(qrows) : null,
      pl = h === "pluviometrie" ? rain(qrows) : null,
      lm = h === "limnimetrie" ? limni(qrows) : null;
    const detail = qrows.map((r) => ({
      Code: code(h, r),
      Localité: txt(r.nom_site || r.localite || r.village),
      Commune: txt(r.commune),
      Date: date(r.date_observation),
      Heure: hour(r),
      Valeur: num(r[CFG[h].value]),
      Unité: CFG[h].unit,
      "Statut du contrôle": r.__status,
      ...(h === "limnimetrie" ? { "Cours d’eau": txt(r.cours_eau || r.nom_cours_eau || r.nom_site) } : {}),
    }));
    if (format === "csv")
      return new Response(csv(detail), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="psore_${h}_donnees.csv"`,
        },
      });
    if (format === "xlsx") {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet([
          { Indicateur: "Reçues", Valeur: q.total },
          { Indicateur: "Validées", Valeur: q.valid },
          { Indicateur: "À vérifier", Valeur: q.verify },
          { Indicateur: "Rejetées", Valeur: q.rejected },
          { Indicateur: "Doublons exacts", Valeur: q.duplicates },
          { Indicateur: "Valeurs atypiques", Valeur: q.atypical },
          { Indicateur: "GPS invalides/absents", Valeur: q.gps },
          ...(pz
            ? [
                { Indicateur: "Évolution pondérée (m)", Valeur: pz.deltaStations },
                { Indicateur: "Taux moyen communes (%)", Valeur: pz.rateCommunes },
                { Indicateur: "Taux global stations (%)", Valeur: pz.rateStations },
              ]
            : []),
          ...(pl
            ? [
                { Indicateur: "Pluviométrie moyenne (mm)", Valeur: pl.average },
                { Indicateur: "Cumul moyen par station (mm)", Valeur: pl.total },
                { Indicateur: "Minimum (mm)", Valeur: pl.min },
                { Indicateur: "Maximum (mm)", Valeur: pl.max },
                { Indicateur: "Jours pluvieux", Valeur: pl.rainyDays },
              ]
            : []),
        ]),
        "Synthèse",
      );
      if (pz) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(pz.communes), "Piézo par commune");
      if (lm) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(lm), "Cours d’eau par station");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), "Données");
      return new Response(XLSX.write(wb, { type: "array", bookType: "xlsx" }), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="psore_${h}_rapport.xlsx"`,
        },
      });
    }
    return NextResponse.json({ error: "Format invalide" }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json(
      { ok: false, error: e?.message || "Génération du rapport impossible" },
      { status: 500 },
    );
  }
}
