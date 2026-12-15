import {NextRequest,NextResponse} from "next/server"
import {supabaseAdmin as db} from "@/lib/supabase-admin"
import {requireApiRole} from "@/lib/auth-server"
import {ROLE_ADMIN,ROLE_SUPER_ADMIN} from "@/lib/permissions"

export const dynamic="force-dynamic"
const targets:Record<string,string[]>={
  pluviometrie:["observations_pluvio","code_station,date_observation,pluie_24h_mm"],
  piezometrie:["observations_piezo","code_piezo,date_observation,niveau_statique"],
  limnimetrie:["observations_limni","code_station,date_observation,periode,hauteur_eau"],
  points_eau:["points_eau","code_pe,date_collecte,type_ouvrage"]
}
const reply=(data:object,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}})
export async function GET(req:NextRequest){
  const auth=await requireApiRole(req,[ROLE_ADMIN,ROLE_SUPER_ADMIN])
  if(auth.response)return auth.response
  const host=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL||"https://example.invalid").hostname
  const project=host.match(/^([a-z0-9]{20})\.supabase\.co$/)?.[1]??null
  const result=await db.from("psore_reviews").select("id,source_id,reviewed_at").limit(1)
  return reply({project,registry:result.error?result.error.code||"indisponible":Array.isArray(result.data)?"accessible":"indisponible"})
}
export async function POST(req:NextRequest){
  const auth=await requireApiRole(req,[ROLE_ADMIN,ROLE_SUPER_ADMIN])
  if(auth.response)return auth.response
  const b=await req.json().catch(()=>null)
  if(!b||typeof b.module!=="string"||!Object.hasOwn(targets,b.module)||typeof b.source_id!=="string"||!/^[-a-zA-Z0-9_:]{1,150}$/.test(b.source_id))return reply({error:"Référence invalide."},400)
  const {module,source_id}=b
  const [table,fields]=targets[module]
  const current=await db.from(table).select(fields).eq("source_entry_id",source_id).maybeSingle()
  if(current.error)return reply({error:"Lecture impossible."},503)
  if(!current.data)return reply({error:"Identifiant introuvable dans ce module."},404)
  const history=await db.from("psore_reviews").select("*").eq("module",module).eq("source_id",source_id).order("reviewed_at",{ascending:false}).limit(100)
  if(history.error)return reply({error:"Registre indisponible. Code "+(history.error.code||"inconnu")},503)
  const previous_id=history.data[0]?.id??null
  if(b.action==="read")return reply({original:current.data,history:history.data,previous_id})
  if(b.action!=="save"||!["Provisoire","Validé","À vérifier","Rejeté"].includes(b.status)||typeof b.reason!=="string"||!b.reason.trim()||b.reason.length>1000||typeof b.proposal!=="string"||b.proposal.length>500)return reply({error:"Décision ou justification invalide."},400)
  if(previous_id!==b.previous_id||JSON.stringify(current.data)!==JSON.stringify(b.original))return reply({error:"Fiche modifiée. Rechargez-la."},409)
  const {error}=await db.from("psore_reviews").insert({module,source_id,previous_id,author_id:auth.ctx.user.id,status:b.status,reason:b.reason.trim(),proposal:b.proposal.trim()||null,original:current.data})
  return error?reply({error:"Écriture refusée. Rechargez la fiche."},409):reply({ok:true})
}
