import { HYDRO_CFG, loadHydroRows, loadOfficialStations } from "@/lib/hydro-data";
import { NETWORK_STATIONS, type HydroModule } from "@/lib/network-registry";

function numberOf(value: unknown) {
  if (value == null || !String(value).trim()) return null;
  const n = Number(String(value).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export async function observations(module: HydroModule, today: string) {
  const cfg = HYDRO_CFG[module];
  const [source, stations] = await Promise.allSettled([loadHydroRows(module),loadOfficialStations(module)]);
  const data = source.status === "fulfilled" ? source.value : null;
  const available = !!data && !data.error && !data.source.startsWith("En attente");
  const rows = available ? data.rows : [];
  const locations = stations.status === "fulfilled" ? stations.value : [];
  const series = NETWORK_STATIONS[module].map(meta => {
    const readings: {day:string;value:number;period:string}[] = [];
    const seen = new Set<string>();
    const station = locations.find(row=>row.code_site===meta.code);
    let position: number[] | null = null;
    function locate(row: Record<string,unknown>) {
      const x=numberOf(row.longitude), y=numberOf(row.latitude);
      if (x!==null && y!==null && x>=-8.5 && x<=-6.5 && y>=12 && y<=14) position=[x,y];
    }
    if(station) locate(station);
    for(const row of rows){
      if(row.code_site!==meta.code) continue;
      if(!position) locate(row);
      const day=String(row.date_observation||"").slice(0,10);
      const value=numberOf(row[cfg.valueField]);
      if(!/^\d{4}-\d\d-\d\d$/.test(day) || day>today || !Number.isFinite(Date.parse(day)) ||
         new Date(day).toISOString().slice(0,10)!==day || value===null || (module==="pluviometrie" && value<0)) continue;
      const period=module==="limnimetrie" ? String(row.periode||row.heure_observation||"").slice(0,20) : "";
      const key=JSON.stringify([day,period,value]);
      if(!seen.has(key)){seen.add(key);readings.push({day,period,value})}
    }
    readings.sort((a,b)=>b.day.localeCompare(a.day)||a.period.localeCompare(b.period));
    return {code:meta.code,short:meta.shortCode,village:meta.locality,commune:meta.commune,
      position,available,history:readings,readings:readings.slice(0,30)};
  });
  return {module,series,available};
}
