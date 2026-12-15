import { supabaseAdmin as db } from "@/lib/supabase-admin"
import { HYDRO_CFG } from "@/lib/hydro-data"
import { OFFICIAL_NETWORK, type HydroModule } from "@/lib/network-registry"
import { audit } from "@/lib/surveillance"
import { buildPublicOverview } from "@/services/public/overview"

async function read(table:string, fields:string){
  const rows:any[]=[]
  for(;;){
    const {data,error,count}=await db.from(table).select(fields,{count:"exact"}).order("id").range(rows.length,rows.length+499)
    if(error || !data || count==null) throw Error("Lecture impossible")
    rows.push(...data)
    if(rows.length===count) return rows
    if(!data.length || rows.length>count) throw Error("Lecture incomplète")
  }
}
export async function surveillance(){
  const now=new Date()
  const today=now.toISOString().slice(0,10)
  const overview=await buildPublicOverview(now)
  const modules={pluviometrie:"releves",piezometrie:"mesures",limnimetrie:"lectures",points_eau:"inventaire"}
  return Promise.all(Object.entries(modules).map(async ([module,source])=>{
    const key=module as HydroModule
    const config=HYDRO_CFG[key]
    const displayed=config?overview.modules[key].measurements:overview.points.count
    const {data}=await db.from("sync_log").select("date_sync,statut,message").eq("module",module).eq("source",source).order("date_sync",{ascending:false}).limit(1).maybeSingle()
    // Never compare a delta to the complete historical table.
    const match=data?.statut==="success" && /mode=full,/.test(data.message) && data.message.match(/\/(\d+) intégré/)
    const base={module,displayed,sourceCount:match?Number(match[1]):null,last:data?.date_sync??null,status:data?.statut??null}
    try{
      const [rows,parents]=config?await Promise.all([
        read(config.observationTable,["id","source_entry_id","source_parent_id","date_observation",config.stationIdField,config.codeField,config.valueField,...(module==="limnimetrie"?["periode"]:[])].join(",")),
        read(config.stationTable,"id,source_entry_id,"+config.codeField)
      ]):[await read("points_eau","id,source_entry_id,code_pe,date_collecte,latitude,longitude"),[]]
      return {...base,audit:audit(rows,parents,OFFICIAL_NETWORK[key]?.codes||[],today,config?.valueField||"coordinates")}
    }catch{return {...base,audit:null}}
  }))
}
