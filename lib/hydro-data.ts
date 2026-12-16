import { hasSupabaseAdminEnv, supabaseAdmin } from "@/lib/supabase-admin";
import { networkTotal, resolveStation, type HydroModule } from "@/lib/network-registry";

export type HydroRow = Record<string, any>;

type HydroCfg = {
  view: string;
  observationTable: string;
  stationTable: string;
  codeField: "code_station" | "code_piezo";
  stationIdField: "station_id" | "piezometre_id";
  valueField: string;
  dateField: string;
};

export const HYDRO_CFG: Record<HydroModule, HydroCfg> = {
  pluviometrie: { view: "v_pluviometrie_dashboard_v50", observationTable: "observations_pluvio", stationTable: "stations_pluvio", codeField: "code_station", stationIdField: "station_id", valueField: "pluie_24h_mm", dateField: "date_observation" },
  piezometrie: { view: "v_piezometrie_dashboard_v50", observationTable: "observations_piezo", stationTable: "piezometres", codeField: "code_piezo", stationIdField: "piezometre_id", valueField: "niveau_statique", dateField: "date_observation" },
  limnimetrie: { view: "v_limnimetrie_dashboard_v50", observationTable: "observations_limni", stationTable: "stations_limni", codeField: "code_station", stationIdField: "station_id", valueField: "hauteur_eau", dateField: "date_observation" },
};

function text(v: any) { return String(v ?? "").trim(); }
function dateText(v: any) { return text(v).slice(0, 10); }

function enrichWithMeta(module: HydroModule, row: HydroRow, rawCode: any, parent?: HydroRow | null) {
  const p = parent || {};
  const locality = p.village || p.localite || p.nom_station || p.cours_eau || row.village || row.localite || row.nom_site;
  const resolution = resolveStation(module, { code: rawCode, locality });
  const meta = resolution.meta;
  if (!meta) return null;
  const latitude = row.latitude ?? p.latitude ?? null;
  const longitude = row.longitude ?? p.longitude ?? null;
  const name = meta.locality || row.nom_site || p.nom_station || p.localite || p.cours_eau || p.village || meta.code;
  return {
    ...row,
    code_site: meta.code,
    code_station: module === "piezometrie" ? row.code_station : meta.code,
    code_piezo: module === "piezometrie" ? meta.code : row.code_piezo,
    code_court: meta.shortCode || row.code_court || null,
    nom_site: name,
    commune: meta.commune || row.commune || p.commune || "Non renseignée",
    village: meta.locality || row.village || p.village || null,
    latitude,
    longitude,
    __station_officielle: true,
    __resolution: resolution.confidence,
  };
}

async function operationalCutoff() {
  if (!hasSupabaseAdminEnv()) return "";
  try {
    const { data, error } = await supabaseAdmin.from("system_settings").select("value").eq("key", "operational_data_start_date").maybeSingle();
    return error ? "" : text(data?.value);
  } catch { return ""; }
}

async function loadFromView(module: HydroModule) {
  const cfg = HYDRO_CFG[module];
  const { data, error } = await readAllRows(cfg.view, "id");
  if (error) return { rows: [] as HydroRow[], error: error.message };
  const valid: HydroRow[] = [];
  let rejected = 0;
  for (const r of data || []) {
    const rawCode = r.code_site || r[cfg.codeField];
    const e = enrichWithMeta(module, r, rawCode);
    if (e) valid.push(e); else rejected++;
  }
  return { rows: valid, rejected, error: "" };
}

// Read every page; PostgREST may cap responses below the requested limit.
async function readAllRows(table: string, orderKey: string) {
  const rows: HydroRow[] = [];
  const size = 500;
  for (let offset = 0; ; ) {
    const { data, error } = await supabaseAdmin.from(table).select("*").order(orderKey, { ascending: true }).range(offset, offset + size - 1);
    if (error) return { data: [] as HydroRow[], error };
    rows.push(...(data || []));
    if (!data?.length) return { data: rows, error: null };
    // Advance by actual returned length if the server applies a smaller cap.
    offset += data.length;
  }
}

async function loadFromRaw(module: HydroModule) {
  const cfg = HYDRO_CFG[module];
  const [obsRes, stationRes] = await Promise.all([
    readAllRows(cfg.observationTable, "id"),
    readAllRows(cfg.stationTable, "id"),
  ]);
  if (obsRes.error) return { rows: [] as HydroRow[], rejected: 0, error: obsRes.error.message };
  const stations = stationRes.data || [];
  const bySource = new Map(stations.map((s: any) => [text(s.source_entry_id), s]));
  const byId = new Map(stations.map((s: any) => [text(s.id), s]));
  const valid: HydroRow[] = [];
  let rejected = 0;
  for (const r of obsRes.data || []) {
    const src = text(r.source_parent_id);
    const id = text(r[cfg.stationIdField]);
    const parent = (src && bySource.get(src)) || (id && byId.get(id)) || null;
    const rawCode = parent?.[cfg.codeField] || r[cfg.codeField] || r.code_site;
    const e = enrichWithMeta(module, r, rawCode, parent);
    if (e) valid.push(e); else rejected++;
  }
  return { rows: valid, rejected, error: stationRes.error?.message || "" };
}

export async function loadHydroRows(module: HydroModule) {
  if (!hasSupabaseAdminEnv()) return { rows: [] as HydroRow[], historicalRows: [] as HydroRow[], source: "En attente configuration Supabase", rejected: 0, network: networkTotal(module), cutoff: "" };
  const cutoff = await operationalCutoff();
  // V5.2 : les tables brutes + relation parent/enfant sont la source canonique. Les vues restent un secours.
  const raw = await loadFromRaw(module);
  const view = raw.error && !raw.rows.length ? await loadFromView(module) : { rows: [], rejected: 0, error: "" };
  let historicalRows = raw.rows;
  let rejected = raw.rejected || 0;
  let source = "Supabase — parents/enfants rapprochés du référentiel canonique V5.2";
  if (!historicalRows.length && raw.error) {
    historicalRows = view.rows;
    rejected = view.rejected || 0;
    source = `Supabase — ${HYDRO_CFG[module].view} (secours)`;
  }
  const today = new Date().toISOString().slice(0,10);
  const futureRows = historicalRows.filter(r => {
    const d = dateText(r[HYDRO_CFG[module].dateField]);
    return !!d && d > today;
  });
  const rows = historicalRows.filter(r => {
    const d = dateText(r[HYDRO_CFG[module].dateField]);
    if(!d || d > today) return false;
    return cutoff ? d >= cutoff : true;
  });
  return { rows, historicalRows, futureRows, source, rejected, network: networkTotal(module), cutoff, error: !historicalRows.length && raw.error && view.error ? "Sources hydrologiques indisponibles" : "" };
}

export async function loadOfficialStations(module: HydroModule) {
  if (!hasSupabaseAdminEnv()) return [] as HydroRow[];
  const cfg = HYDRO_CFG[module];
  const { data } = await readAllRows(cfg.stationTable, "id");
  const byCode = new Map<string, HydroRow>();
  for (const r of data || []) {
    const meta = resolveStation(module,{code:r[cfg.codeField],locality:r.village||r.localite||r.nom_station||r.cours_eau}).meta;
    if (!meta) continue;
    const prev = byCode.get(meta.code);
    const currentTime = Date.parse(text(r.synced_at) || text(r.updated_at) || text(r.created_at) || "1970-01-01");
    const prevTime = Date.parse(text(prev?.synced_at) || text(prev?.updated_at) || text(prev?.created_at) || "1970-01-01");
    if (!prev || currentTime >= prevTime) byCode.set(meta.code, enrichWithMeta(module, r, meta.code, r)!);
  }
  return Array.from(byCode.values());
}
