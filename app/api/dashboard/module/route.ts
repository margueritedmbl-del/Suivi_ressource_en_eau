import { quality, reportRows, invalidPeriod, piezoSummary } from "@/lib/report-hydro";
import {requireApiRole} from "@/lib/auth-server";
import {ENABLED_ROLES} from "@/lib/permissions";
export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

import { NextRequest, NextResponse } from "next/server";
import { distinctOfficialSites, networkTotal, NETWORK_STATIONS, type HydroModule } from "@/lib/network-registry";
import { loadHydroRows } from "@/lib/hydro-data";

type Row = Record<string, any>;
type Cfg = { label: string; valueKey: string; dateKey: string; module: string };
const CFG: Record<string, Cfg> = {
  pluviometrie: { label: "Pluviométrie", valueKey: "pluie_24h_mm", dateKey: "date_observation", module: "pluviometrie" },
  piezometrie: { label: "Piézométrie", valueKey: "niveau_statique", dateKey: "date_observation", module: "piezometrie" },
  limnimetrie: { label: "Limnimétrie", valueKey: "hauteur_eau", dateKey: "date_observation", module: "limnimetrie" },
};
const text = (v: any) => String(v ?? "").trim();
const num = (v: any) => { const raw = text(v).replace(",", "."); if (!raw) return null; const n = Number(raw); return Number.isFinite(n) ? n : null; };
const dateText = (v: any) => text(v).slice(0, 10);
const siteCode = (r: Row) => text(r.code_site || r.code_station || r.code_piezo || r.station_id || r.piezometre_id);
function isAlert(r: Row) { return Boolean(r.alerte_valeur || r.alerte_gps || r.alerte_donnee || r.alerte_secheresse || r.alerte_crue); }
function counts(rows: Row[], key: string | ((r: Row) => string)) { const m = new Map<string, number>(); rows.forEach(r => { const k = typeof key === "function" ? key(r) : text(r[key]); const label = k || "Non renseigné"; m.set(label, (m.get(label) || 0) + 1); }); return Array.from(m.entries()).map(([label, value]) => ({ label, value })).sort((a,b) => b.value-a.value || a.label.localeCompare(b.label)); }
function avg(rows: Row[], key: string) { const xs = rows.map(r => num(r[key] ?? r.valeur_observee)).filter((x): x is number => x !== null); return xs.length ? Math.round(xs.reduce((a,b)=>a+b,0)/xs.length*100)/100 : null; }
function byDate(rows: Row[], dateKey: string, valueKey: string) { const m = new Map<string,{n:number,sum:number}>(); rows.forEach(r=>{const d=dateText(r[dateKey])||"Non daté",v=num(r[valueKey]??r.valeur_observee),z=m.get(d)||{n:0,sum:0};if(v!==null){z.n++;z.sum+=v;}m.set(d,z);});return Array.from(m.entries()).sort(([a],[b])=>a.localeCompare(b)).map(([label,v])=>({label,value:v.n?Math.round(v.sum/v.n*100)/100:0})).slice(-24); }
function alertTypes(rows: Row[]) { const out=[{label:"Valeur",value:rows.filter(r=>r.alerte_valeur).length},{label:"GPS",value:rows.filter(r=>r.alerte_gps).length},{label:"Donnée",value:rows.filter(r=>r.alerte_donnee).length},{label:"Seuil sécheresse",value:rows.filter(r=>r.alerte_secheresse).length},{label:"Seuil crue",value:rows.filter(r=>r.alerte_crue).length}].filter(x=>x.value>0);return out.length?out:[{label:"Aucune alerte",value:0}]; }
function piezoIndicators(rows: Row[]) {
 const p=piezoSummary(rows);
 return {deltaStations:p.evolution,rateStations:p.taux,deltaCommunes:p.deltaCommunes,rateCommunes:p.moyenneCommunes,
   communes:p.communes.map(c=>({commune:c.commune,stations:c.stations,observations:c.mesures,delta:c.evolution,rate:c.taux}))};
}

function latestPiezoByStation(rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const code = text(row.code_site || row.code_piezo);
    const date = dateText(row.date_observation);
    if (!code || !date || row.__future) continue;
    const key = code + "|" + date;
    const group = groups.get(key) || [];
    group.push(row);
    groups.set(key, group);
  }
  const latest = new Map<string, Row>();
  for (const group of groups.values()) {
    const values = group.map(r => num(r.niveau_statique ?? r.valeur_observee));
    // Identical repeated readings are usable for comparison, conflicting readings require review.
    if (values.some(v => v === null) || new Set(values).size !== 1) continue;
    const row = group.find(r => r.__usable && !r.__gpsBad);
    if (!row) continue;
    const code = text(row.code_site || row.code_piezo);
    const previous = latest.get(code);
    if (!previous || dateText(row.date_observation) > dateText(previous.date_observation)) latest.set(code, row);
  }
  return Array.from(latest.values());
}
async function readRows(moduleName: HydroModule) { const loaded=await loadHydroRows(moduleName);return{error:loaded.error,rows:loaded.rows as Row[],historicalRows:loaded.historicalRows as Row[],futureRows:(loaded.futureRows||[]) as Row[],source:loaded.source,rejected:loaded.rejected||0,cutoff:loaded.cutoff||""}; }
export async function GET(req: NextRequest) {const guard=await requireApiRole(req,[...ENABLED_ROLES]);if(guard.response)return guard.response; if(invalidPeriod(req.nextUrl.searchParams))return NextResponse.json({error:"Période invalide"},{status:400}); const moduleName=req.nextUrl.searchParams.get("module")||"pluviometrie",cfg=CFG[moduleName];if(!cfg)return NextResponse.json({ok:false,error:"Module invalide"},{status:400});const loaded=await readRows(moduleName as HydroModule);if(loaded.error)return NextResponse.json({ok:false,error:loaded.error},{status:503});const filtered=reportRows(loaded.rows,req.nextUrl.searchParams),q=quality(filtered,moduleName as HydroModule),valid=q.filter(r=>r.__status==="Validée"),values=valid.map(r=>num(r[cfg.valueKey]??r.valeur_observee)).filter((x):x is number=>x!==null),official=distinctOfficialSites(moduleName as HydroModule,valid),total=networkTotal(moduleName as HydroModule),latest=[...valid].sort((a,b)=>dateText(b[cfg.dateKey]).localeCompare(dateText(a[cfg.dateKey]))).slice(0,500),pi=moduleName==="piezometrie"?piezoIndicators(q):null;const gpsMissing=new Set(q.filter(r=>r.alerte_gps||!Number.isFinite(num(r.latitude) as number)||!Number.isFinite(num(r.longitude) as number)).map(siteCode).filter(Boolean));const qs={total:q.length,valid:valid.length,rejected:q.filter(r=>r.__status==="Rejetée").length,verify:q.filter(r=>r.__status==="À vérifier").length,duplicates:q.filter(r=>r.__duplicate).length,atypical:q.filter(r=>r.__atypical).length,gps:q.filter(r=>r.__gpsBad).length,future:q.filter(r=>r.__future).length};return NextResponse.json({ok:true,source:loaded.source,module:cfg.module,label:cfg.label,stats:{observations:valid.length,sites:total,sites_avec_donnees:official.size,couverture_pct:total?Math.round(official.size/total*100):0,moyenne:values.length?Math.round(values.reduce((a,b)=>a+b,0)/values.length*100)/100:null,minimum:values.length?Math.min(...values):null,maximum:values.length?Math.max(...values):null,alertes:qs.verify,sans_gps:gpsMissing.size,non_exploitables:loaded.rejected,historique_synchronise:loaded.historicalRows.length,donnees_futures_a_verifier:loaded.futureRows.length,seuil_operationnel:loaded.cutoff||null,derniere_observation:latest[0]?dateText(latest[0][cfg.dateKey]):null,...(pi?{remontee_moyenne_m:pi.deltaCommunes,taux_moyen_communes_pct:pi.rateCommunes,remontee_global_stations_m:pi.deltaStations,taux_global_stations_pct:pi.rateStations,communes_piezo:pi.communes}:{}),qualite:qs},charts:{communes:counts(valid,"commune"),sites:counts(valid,siteCode),evolution:byDate(valid,cfg.dateKey,cfg.valueKey),alertes:alertTypes(q)},filters:{communes:Array.from(new Set(NETWORK_STATIONS[moduleName as HydroModule].map(x=>x.commune).filter(Boolean) as string[])).sort((a,b)=>a.localeCompare(b,"fr")),sites:NETWORK_STATIONS[moduleName as HydroModule].map(x=>x.code)},data:latest,...(moduleName==='piezometrie'?{referenceComparisons:latestPiezoByStation(q)}:{})}); }