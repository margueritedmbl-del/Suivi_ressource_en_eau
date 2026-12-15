type Row = Record<string, any>
function validDate(d:string, today:string) {
  return /^\d{4}-\d\d-\d\d$/.test(d) && d <= today && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10) === d
}

export function audit(rows:Row[], parents:Row[], codes:string[], today:string, field:string) {
  const points = field === "coordinates"
  const twice = field === "hauteur_eau"
  const registry = new Map(parents.map(p=>[p.id,p]))
  const alerts:{id:string,reason:string}[]=[]
  const samples=new Map<string,{id:string,value:number}[]>()
  function flag(id:string,reason:string){
    if(id && alerts.length<100)alerts.push({id,reason})
  }
  const slots = new Set<string>()
  const ids = new Set<string>()
  const stations = codes.map(code=>({code,last:"",received:0,expected:twice?60:30}))
  const start = new Date(Date.parse(today)-30*86400000).toISOString().slice(0,10)
  let orphan=0, mismatch=0, duplicates=0, dates=0, values=0, missingId=0, unknown=0
  for (const r of rows) {
    const id=r.source_entry_id
    if(!id) missingId++
    const repeated=id && ids.has(id)
    if(id) ids.add(id)
    if(repeated)flag(id,"Identifiant répété")
    if(points){
      if(!validDate(String(r.date_collecte||""),today)){dates++;flag(id,"Date de collecte")}
      if(repeated || (r.code_pe && slots.has(r.code_pe))){duplicates++;flag(id,"Code ou identifiant répété")}
      if(r.code_pe) slots.add(r.code_pe)
      if([r.latitude,r.longitude].some(v=>v==null||!Number.isFinite(Number(v))) || Math.abs(r.latitude)>90 || Math.abs(r.longitude)>180){values++;flag(id,"Coordonnées")}
      continue
    }
    const p=registry.get(r.piezometre_id ?? r.station_id)
    if(!p){orphan++;flag(id,"Parent absent")}
    const code=p?.code_piezo ?? p?.code_station
    const conflict=p && ((r.source_parent_id && r.source_parent_id!==p.source_entry_id) ||
      ((r.code_piezo||r.code_station) && (r.code_piezo||r.code_station)!==code))
    if(conflict){mismatch++;flag(id,"Lien incohérent")}
    const station=stations.find(x=>x.code===code)
    if(p && !station){unknown++;flag(id,"Station inconnue")}
    const day=String(r.date_observation||"")
    const valid=validDate(day,today)
    if(!valid){dates++;flag(id,"Date")}
    const invalid=r[field]==null || !Number.isFinite(Number(r[field])) || (field==="pluie_24h_mm" && Number(r[field])<0)
    if(invalid){values++;flag(id,"Valeur")}
    const period=twice ? String(r.periode||"").trim().toLowerCase() : "jour"
    const key=JSON.stringify([code,day,period])
    if(repeated || (station && valid && period && slots.has(key))){duplicates++;flag(id,"Créneau répété");continue}
    if(!station || !valid || conflict) continue
    if(day>station.last) station.last=day
    if(!period) {values++;flag(id,"Période absente");continue}
    if(!invalid && (field!=="pluie_24h_mm" || Number(r[field])>0)){
      const series=samples.get(code)||[]
      series.push({id,value:Number(r[field])})
      samples.set(code,series)
    }
    slots.add(key)
    if(day>=start && day<today){
      const daily=JSON.stringify([code,day])
      if(!slots.has(daily) || (twice && !slots.has(daily+"2"))){
        station.received++
        slots.add(slots.has(daily)?daily+"2":daily)
      }
    }
  }
  let extremes=0
  for(const series of samples.values()){
    if(series.length<20)continue
    series.sort((a,b)=>a.value-b.value)
    const q1=series[Math.floor(series.length/4)].value
    const q3=series[Math.floor(3*series.length/4)].value
    const margin=3*(q3-q1)
    if(!margin)continue
    for(const item of series)if(item.value<q1-margin||item.value>q3+margin){
      extremes++
      flag(item.id,"Valeur extrême à examiner")
    }
  }
  return {alerts,extremes,total:rows.length,orphan:points?null:orphan,mismatch,duplicates,dates,values,missingId,unknown,stations,start}
}
