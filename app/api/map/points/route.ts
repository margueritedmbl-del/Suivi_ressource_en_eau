export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import pointsEauInventaire from "@/public/data/points-eau-inventaire.json";
import { supabaseAdmin, hasSupabaseAdminEnv } from "@/lib/supabase-admin";
import { getAuthContext } from "@/lib/auth-server";
import piezos from "@/public/data/referentiels/piezometres_reference.json";
import { NETWORK_STATIONS, networkTotal, officialCodeStrict, stationMetaByCode, type HydroModule } from "@/lib/network-registry";
import { loadOfficialStations } from "@/lib/hydro-data";

const allowed = new Set(["pluviometrie", "piezometrie", "limnimetrie", "points_eau"]);
const moduleColors: Record<string, string> = { points_eau: "#0077B6", piezometrie: "#48CAE4", pluviometrie: "#7C3AED", limnimetrie: "#16A34A" };
const fallback:any[] = [];
function text(v: any) { return String(v ?? "").trim(); }
function esc(v: any) { return text(v).replace(/[<>&"]/g, (c) => ({"<":"&lt;",">":"&gt;","&":"&amp;","\"":"&quot;"}[c] as string)); }
function num(v: any) { const raw = String(v ?? "").trim(); if (!raw) return null; const n = Number(raw.replace(",", ".")); return Number.isFinite(n) ? n : null; }
function lower(v: any) { return text(v).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); }
function valid(r: any) { return r && r.latitude !== null && r.longitude !== null && Number.isFinite(Number(r.latitude)) && Number.isFinite(Number(r.longitude)); }
function colorPoint(r: any, theme: string) {
  const value = lower(theme === "type" ? r.type_infrastructure : theme === "rehabilitation" ? r.priorite_rehabilitation : theme === "equipement" ? r.equipement : theme === "organe" ? r.organe_gestion : theme === "qualite" ? (r.alerte_qualite_eau ? "alerte" : "normal") : theme === "donnees" ? (r.alerte_gps ? "gps" : "ok") : r.statut_fonctionnalite);
  if (theme === "type") return value.includes("forage") ? "#0077B6" : value.includes("puits") ? "#B45309" : "#64748b";
  if (theme === "rehabilitation") return value.includes("elevee") ? "#dc2626" : value.includes("moyenne") ? "#f97316" : value.includes("faible") ? "#eab308" : "#64748b";
  if (theme === "equipement") return value.includes("pmh") ? "#2563eb" : value.includes("shv") || value.includes("shp") ? "#7c3aed" : value.includes("saep") || value.includes("saes") ? "#0891b2" : value.includes("non") ? "#991b1b" : "#64748b";
  if (theme === "organe") return value === "oui" ? "#16a34a" : value === "non" ? "#dc2626" : "#64748b";
  if (theme === "qualite") return value.includes("alerte") ? "#be123c" : "#16a34a";
  if (theme === "donnees") return value.includes("gps") ? "#f97316" : "#16a34a";
  if (value.includes("non fonctionnel")) return "#dc2626";
  if (value.includes("abandon")) return "#111827";
  if (value.includes("partiel")) return "#f97316";
  if (value.includes("fonctionnel")) return "#16a34a";
  return "#64748b";
}
function normalizePe(r: any) {
  const ph = num(r.ph ?? r["40_pH_"]);
  const temp = num(r.temperature_c ?? r["39_Temprature_C"]);
  const lat = num(r.latitude ?? r["lat_10_Coordonnes_infras"]);
  const lon = num(r.longitude ?? r["long_10_Coordonnes_infras"]);
  const statut = text(r.statut_fonctionnalite ?? r.fonctionnalite_forage ?? r["24_Fonctionnalit_for"] ?? r.etat) || "Non renseigné";
  const probleme = text(r.problemes ?? r["48_Problmes_ou_dysfo"]);
  const besoin = text(r.besoin_rehabilitation ?? r["49_Besoin_en_rhabili"]);
  let score = 0;
  if (lower(statut).includes("non fonctionnel") || lower(statut).includes("abandon")) score += 5;
  if (lower(statut).includes("partiel")) score += 3;
  if (besoin) score += 3;
  if (probleme && !["ras", "aucun"].includes(lower(probleme))) score += 2;
  if (ph !== null && (ph < 6.5 || ph > 8.5)) score += 2;
  if (temp !== null && temp > 50) score += 2;
  if (lat === null || lon === null) score += 1;
  const priorite = score >= 8 ? "Élevée" : score >= 4 ? "Moyenne" : "Faible";
  return {
    module: "points_eau",
    code: text(r.code_pe ?? r.title ?? r.ec5_uuid),
    libelle: text(r.localite ?? r["8_Localit_hameauQuar"] ?? r.village ?? r["7_Village"]),
    latitude: lat,
    longitude: lon,
    commune: text(r.commune ?? r["6_Commune"]),
    village: text(r.village ?? r["7_Village"]),
    type_infrastructure: text(r.type_infrastructure ?? r["13_Type"] ?? r.type_ouvrage),
    statut_fonctionnalite: statut,
    equipement: text(r.equipement ?? r.equipement_forage ?? r["25_Equipement"] ?? r["17_Equipement"]),
    organe_gestion: text(r.organe_gestion ?? r["29_Organe_de_Gestion"]),
    priorite_rehabilitation: text(r.priorite_rehabilitation) || priorite,
    ph,
    conductivite: num(r.conductivite ?? r["41_Conductivit_lectr"]),
    tds: num(r.tds ?? r["43_TDS_"]),
    presence_odeur: text(r.presence_odeur ?? r["44_Prsence_dodeur"]),
    recommandation: text(r.recommandation ?? r["53_Recommandation_pa"]),
    alerte_gps: lat === null || lon === null,
    alerte_qualite_eau: (ph !== null && (ph < 6.5 || ph > 8.5)) || (temp !== null && temp > 50) || lower(r.presence_odeur ?? r["44_Prsence_dodeur"]).includes("oui"),
  };
}
function normalizeGeneric(r: any) {
  return {
    module: text(r.module),
    code: text(r.code || r.code_site || r.code_station || r.code_piezo),
    libelle: text(r.libelle || r.nom_station || r.cours_eau || r.commune || r.village),
    latitude: num(r.latitude),
    longitude: num(r.longitude),
    couleur: moduleColors[text(r.module)],
  };
}
async function localPeRows() { return (pointsEauInventaire as any[]).map(normalizePe); }
async function pointsEauTotal(){if(hasSupabaseAdminEnv()){const r=await supabaseAdmin.from("points_eau").select("id",{count:"exact",head:true});if(!r.error&&typeof r.count==="number")return r.count}return(pointsEauInventaire as any[]).length}

async function hydroStationRows() {
  const modules: HydroModule[] = ["pluviometrie", "piezometrie", "limnimetrie"];
  const groups = await Promise.all(modules.map(async (module) => {
    const rows = await loadOfficialStations(module);
    return rows.map((r: any) => ({
      module,
      code: r.code_site || r.code_station || r.code_piezo,
      libelle: r.nom_site || r.village || r.localite || r.cours_eau || r.code_site,
      latitude: num(r.latitude),
      longitude: num(r.longitude),
      commune: r.commune || null,
      village: r.village || null,
      couleur: moduleColors[module],
    }));
  }));
  return groups.flat();
}
async function supabaseRows() {
  if (!hasSupabaseAdminEnv()) return [];
  return hydroStationRows();
}

async function supabasePeRows() {
  if (!hasSupabaseAdminEnv()) return [];
  const { data } = await supabaseAdmin.from("v_points_eau_dashboard").select("*").limit(20000);
  return (data || []).map(normalizePe);
}
function publicPopup(r: any) {
  if (r.module === "points_eau") return `<strong>Point d’eau</strong><br/>Commune : ${esc(r.commune || "--")}<br/>Village/localité : ${esc(r.village || r.libelle || "--")}<br/>Type d’ouvrage : ${esc(r.type_infrastructure || "--")}`;
  const label = r.module === "piezometrie" ? "Piézomètre" : r.module === "pluviometrie" ? "Pluviomètre" : r.module === "limnimetrie" ? "Limnimètre" : r.module;
  return `<strong>${esc(label)}</strong><br/>Code : <b>${esc(r.code || "--")}</b><br/>Emplacement : ${esc(r.libelle || "--")}<br/>Commune : ${esc(r.commune || "--")}`;
}
function connectedPePopup(r: any) {
  return `<strong>Point d’eau</strong><br/><b>${esc(r.code || "")}</b><br/>Commune : ${esc(r.commune || "--")}<br/>Village : ${esc(r.village || "--")}<br/>Type : ${esc(r.type_infrastructure || "--")}<br/>Fonctionnalité : ${esc(r.statut_fonctionnalite || "--")}<br/>Équipement : ${esc(r.equipement || "--")}<br/>Organe : ${esc(r.organe_gestion || "--")}<br/>Priorité : ${esc(r.priorite_rehabilitation || "--")}<br/>pH : ${esc(r.ph ?? "--")}<br/>Conductivité : ${esc(r.conductivite ?? "--")}<br/>TDS : ${esc(r.tds ?? "--")}<br/>Recommandation : ${esc(r.recommandation || "--")}`;
}

export async function GET(req: NextRequest) {
  const theme = req.nextUrl.searchParams.get("theme") || "fonctionnalite";
  const requestedDetail = req.nextUrl.searchParams.get("detail") || "public";
  const ctx = requestedDetail === "connected" ? await getAuthContext(req) : null;
  const detail = ctx ? "connected" : "public";
  const modulesParam = req.nextUrl.searchParams.get("modules") ?? req.nextUrl.searchParams.get("module") ?? "none";
  const modules = modulesParam === "none" ? [] : modulesParam.split(",").map((m) => m.trim()).filter((m) => allowed.has(m));

  let rows: any[] = (await supabaseRows()).filter(valid);
  let source = rows.length ? "Supabase" : "CSV local V2_3";
  // Même implantation que dans Ouvrages intégrés, indépendamment des GPS de collecte.
  if (detail === "connected" && modules.includes("piezometrie")) {
    const sites = NETWORK_STATIONS.piezometrie.flatMap(station => {
      const site = piezos.find(p => p.code === station.shortCode);
      if (!site || !valid(site)) return [];
      return [{
        module: "piezometrie",
        code: station.code,
        libelle: site.village + " (" + site.code + ")",
        village: site.village,
        commune: site.commune,
        latitude: site.latitude,
        longitude: site.longitude,
      }];
    });
    rows = [...rows.filter(r => r.module !== "piezometrie"), ...sites];
    source = (modules.length > 1 ? source + " + " : "") + "Ouvrages intégrés";
  }
  const needPe = modules.includes("points_eau");
  if (needPe) {
    let pe = rows.filter((r) => r.module === "points_eau");
    if (!pe.length) pe = (await supabasePeRows()).filter(valid);
    if (!pe.length) pe = (await localPeRows()).filter(valid);
    rows = [...rows.filter((r) => r.module !== "points_eau"), ...pe];
    if (source !== "Supabase") source = "CSV local V2_3";
  }
  const peAll = await localPeRows();
  const peTotal = await pointsEauTotal();
  const peCarto = peAll.filter(valid).length;
  const summary: Record<string, number> = {
    points_eau: peTotal || peAll.length || rows.filter((r:any)=>r.module==="points_eau").length,
    pluviometrie: networkTotal("pluviometrie"),
    piezometrie: networkTotal("piezometrie"),
    limnimetrie: networkTotal("limnimetrie")
  };
  const cartographiables: Record<string, number> = {
    points_eau: peCarto || rows.filter((r:any)=>r.module==="points_eau"&&valid(r)).length,
    pluviometrie: new Set(rows.filter((r:any)=>r.module==="pluviometrie"&&valid(r)&&officialCodeStrict("pluviometrie",r.code)).map((r:any)=>officialCodeStrict("pluviometrie",r.code))).size,
    piezometrie: new Set(rows.filter((r:any)=>r.module==="piezometrie"&&valid(r)&&officialCodeStrict("piezometrie",r.code)).map((r:any)=>officialCodeStrict("piezometrie",r.code))).size,
    limnimetrie: new Set(rows.filter((r:any)=>r.module==="limnimetrie"&&valid(r)&&officialCodeStrict("limnimetrie",r.code)).map((r:any)=>officialCodeStrict("limnimetrie",r.code))).size
  };
  const data = rows
    .filter((p: any) => modules.includes(p.module))
    .map((r: any) => {
      const base={module:r.module,code:r.code,libelle:r.libelle,latitude:r.latitude,longitude:r.longitude,commune:r.commune||null,village:r.village||null,type_infrastructure:r.type_infrastructure||null,couleur:r.module === "points_eau" ? colorPoint(r, theme) : (moduleColors[r.module] || r.couleur)};
      if(detail!=="connected") return {...base,popup_html:publicPopup(r)};
      return {...r,...base,popup_html:r.module === "points_eau" ? connectedPePopup(r) : publicPopup(r)};
    });

  return NextResponse.json({ ok: true, data, summary, cartographiables, source: rows.length ? source : "aucune donnée", theme, definition:"summary=réseau physique officiel; cartographiables=stations/ouvrages avec GPS valide" });
}
