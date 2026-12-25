import { quality, reportParams, invalidPeriod, reportRows, readingTime } from "@/lib/report-hydro";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import * as XLSX from "xlsx";
import { GET as decision } from "../export-v5-decision/route";
import { GET as pro } from "../export-v5-pro/route";
import { requireApiRole } from "@/lib/auth-server";
import { ROLE_ADMIN, ROLE_DNH, ROLE_SUPER_ADMIN } from "@/lib/permissions";
import { loadHydroRows, type HydroRow } from "@/lib/hydro-data";
import { stationMetaByCode, displayStationCode, type HydroModule } from "@/lib/network-registry";

type Hydro = "pluviometrie" | "piezometrie" | "limnimetrie";
const HYDRO: Hydro[] = ["pluviometrie", "piezometrie", "limnimetrie"];
const CFG: Record<Hydro, { value: string; unit: string; label: string }> = {
  pluviometrie: { value: "pluie_24h_mm", unit: "mm", label: "Précipitations journalières" },
  piezometrie: { value: "niveau_statique", unit: "m", label: "Profondeur du niveau statique" },
  limnimetrie: { value: "hauteur_eau", unit: "cm", label: "Hauteur d’eau du cours d’eau" },
};
const text = (v: any) => String(v ?? "").trim();
const number = (v: any): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
};
const dateText = (v: any) => text(v).slice(0, 10);
const stationCode = (m: Hydro, r: any) => {
  const raw = text(r.code_site || r.code_station || r.code_piezo);
  const meta = stationMetaByCode(m as HydroModule, raw);
  return meta ? displayStationCode(m as HydroModule, meta.code) : raw;
};
const observationHour = readingTime;
function qualitySummary(rows: any[], loaderRejected = 0) {
  return {
    total: rows.length + loaderRejected,
    loaded: rows.length,
    valid: rows.filter((r) => r.__usable).length,
    verify: rows.filter((r) => r.__status === "À vérifier").length,
    rejected: rows.filter((r) => r.__status === "Rejetée").length + loaderRejected,
    duplicates: rows.filter((r) => r.__duplicate).length,
    atypical: rows.filter((r) => r.__atypical).length,
    gps: rows.filter((r) => r.__gpsBad).length,
    future: rows.filter((r) => r.__future).length,
    missingHourReview: rows.filter((r) => r.__fewDailyMeasurements).length,
  };
}

function detailRows(rows: any[], module: Hydro) {
  return rows.map((r) => ({
    Code: stationCode(module, r),
    Localité: text(r.nom_site || r.localite || r.village),
    Commune: text(r.commune),
    Date: dateText(r.date_observation),
    Heure: observationHour(r),
    Valeur: number(r[CFG[module].value]),
    "Valeur source": r.__rawValue,
    Unité: CFG[module].unit,
    "Statut qualité": r.__status,
    "Doublon exact": r.__duplicate ? "Oui" : "Non",
    "Utilisable pour analyse": r.__usable ? "Oui" : "Non",
    "Valeurs contradictoires": r.__conflict ? "Oui" : "Non",
    "Valeur atypique": r.__atypical ? "Oui" : "Non",
    "GPS valide": r.__gpsBad ? "Non" : "Oui",
    ...(module === "limnimetrie"
      ? { "Cours d’eau": text(r.cours_eau || r.nom_cours_eau || r.nom_site || r.localite) }
      : {}),
  }));
}

function csv(rows: any[]) {
  if (!rows.length) return "Aucune donnée\n";
  const headers = Object.keys(rows[0]);
  const quote = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [headers.map(quote).join(";"), ...rows.map((r) => headers.map((h) => quote(r[h])).join(";"))].join(
    "\n",
  );
}

function workbookSource(module: Hydro, rows: any[], q: any, rejected: number) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet([
      { Indicateur: "Reçues", Valeur: q.total + rejected },
      { Indicateur: "Validées", Valeur: q.valid },
      { Indicateur: "À vérifier", Valeur: q.verify },
      { Indicateur: "Rejetées", Valeur: q.rejected + rejected },
      { Indicateur: "Doublons exacts", Valeur: q.duplicates },
    ]),
    "Qualité",
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(detailRows(rows, module)),
    "Données source + qualité",
  );
  return XLSX.write(wb, { type: "array", bookType: "xlsx" });
}

export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, [ROLE_DNH, ROLE_ADMIN, ROLE_SUPER_ADMIN]);
  if ("response" in auth) return auth.response;
  const sp = reportParams(req.nextUrl.searchParams);
  const reportModule = (sp.get("module") || "pluviometrie") as Hydro | "sous_bassin";
  const format = (sp.get("format") || "pdf").toLowerCase();
  const scope = (sp.get("scope") || "analytic").toLowerCase();
  if (invalidPeriod(sp)) return NextResponse.json({ error: "Période invalide" }, { status: 400 });
  if (reportModule === "sous_bassin") return decision(req);
  if (!HYDRO.includes(reportModule)) return NextResponse.json({ error: "Module invalide" }, { status: 400 });
  if (scope === "analytic") return ["pdf", "docx"].includes(format) ? pro(req) : decision(req);
  if (scope !== "source" || !["csv", "xlsx"].includes(format))
    return NextResponse.json({ error: "Export source CSV ou XLSX requis" }, { status: 400 });
  try {
    const loaded = await loadHydroRows(reportModule);
    if (loaded.error) throw new Error(loaded.error);
    const checked = quality(reportRows([...loaded.rows, ...(loaded.futureRows || [])], sp), reportModule);
    const q = qualitySummary(checked);
    if (scope === "source" && format === "xlsx") {
      return new Response(workbookSource(reportModule, checked, q, 0), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename=\"psore_${reportModule}_source-qualite.xlsx\"`,
        },
      });
    }
    return new Response(csv(detailRows(checked, reportModule)), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="psore_' + reportModule + '_source-qualite.csv"',
      },
    });
  } catch (error: any) {
    console.error("PSORE export-v5", error);
    return NextResponse.json(
      { ok: false, error: error?.message || "Génération du rapport impossible" },
      { status: 500 },
    );
  }
}
