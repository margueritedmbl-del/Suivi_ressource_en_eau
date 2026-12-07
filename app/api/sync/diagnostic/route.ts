export const dynamic="force-dynamic";
import {NextRequest,NextResponse} from "next/server";
import {authorizeSync} from "../_auth";
import {getActiveEpicollectSources,withChildParentRef,formRefFromApiUrl} from "@/services/epicollect/sources";
import {hasSupabaseAdminEnv,getSupabaseAdminEnvStatus,supabaseAdmin} from "@/lib/supabase-admin";

const TARGETS:Record<string,{table:string;value?:string}>={"pluviometrie:stations":{table:"stations_pluvio"},"pluviometrie:releves":{table:"observations_pluvio",value:"pluie_24h_mm"},"piezometrie:referentiel":{table:"piezometres"},"piezometrie:mesures":{table:"observations_piezo",value:"niveau_statique"},"limnimetrie:stations":{table:"stations_limni"},"limnimetrie:lectures":{table:"observations_limni",value:"hauteur_eau"},"points_eau:inventaire":{table:"points_eau"}};
async function countRows(table:string,value?:string){try{let q=supabaseAdmin.from(table).select("id",{count:"exact",head:true});if(value)q=q.not(value,"is",null);const{count,error}=await q;return error?{count:null,error:error.message}:{count:Number(count||0),error:null};}catch(e:any){return{count:null,error:e?.message||String(e)}}}

const foreignKeys: Record<string, string> = {
  observations_pluvio: "station_id",
  observations_piezo: "piezometre_id",
  observations_limni: "station_id",
};

async function linkedParentStats(table: string) {
  const key = foreignKeys[table];
  if (!key) return null;
  const [all, missing] = await Promise.all([
    supabaseAdmin.from(table).select("id", { count: "exact", head: true }),
    supabaseAdmin.from(table).select("id", { count: "exact", head: true }).is(key, null),
  ]);
  if (all.count === null || missing.count === null || all.error || missing.error) {
    return { total: null, linked: null, unresolved: null, error: "Comptage indisponible" };
  }
  return { total: all.count, linked: all.count - missing.count, unresolved: missing.count, error: null };
}

async function readParentIds(table: string, field: string, module?: string) {
  const ids: string[] = [];
  for (let offset = 0; ; ) {
    let query = supabaseAdmin.from(table).select(field);
    if (module) query = query.eq("module", module);
    const order = module ? "source_parent_id" : "id";
    const { data, error } = await query.order(order).range(offset, offset + 499);
    if (error) throw error;
    if (!data?.length) return ids;
    for (const row of data) ids.push(String((row as unknown as Record<string, unknown>)[field] ?? ""));
    offset += data.length;
  }
}

async function registryStats(module: string, table: string) {
  try {
    const [registry, children] = await Promise.all([
      readParentIds("epicollect_parent_registry", "source_parent_id", module),
      foreignKeys[table] ? readParentIds(table, "source_parent_id") : Promise.resolve([]),
    ]);
    const parents = new Set(registry.filter(Boolean));
    return { parents_registre: parents.size, enfants_lies_registre: children.filter(id => parents.has(id)).length, error: null };
  } catch {
    return { parents_registre: null, enfants_lies_registre: null, error: "Registre indisponible" };
  }
}
async function probeApi(apiUrl:string){try{const u=new URL(apiUrl);u.searchParams.set("per_page","1");u.searchParams.set("page","1");const r=await fetch(u.toString(),{cache:"no-store",headers:{Accept:"application/json","User-Agent":"PSORE-Diagnostic/5.2.1"}});const text=await r.text();if(!r.ok)return{ok:false,status:r.status,error:text.slice(0,300)};const j=JSON.parse(text);const meta=j?.meta||j?.data?.meta||{};const entries=j?.data?.entries||j?.entries||[];return{ok:true,status:r.status,total:Number.isFinite(Number(meta.total))?Number(meta.total):null,sample_keys:Array.isArray(entries)&&entries[0]?Object.keys(entries[0]).slice(0,30):[]};}catch(e:any){return{ok:false,status:null,error:e?.message||String(e)}}}
export async function GET(req:NextRequest){const auth=await authorizeSync(req);if(!auth.ok)return auth.response;const shouldProbe=req.nextUrl.searchParams.get("probe")==="1";const raw=await getActiveEpicollectSources();const out=[] as any[];for(const s of raw){const moduleSources=raw.filter(x=>x.module===s.module);const effective=withChildParentRef(s,moduleSources);const t=TARGETS[`${s.module}:${s.type_source}`];const c=t?await countRows(t.table,t.value):{count:null,error:"cible inconnue"};const relation=t?await linkedParentStats(t.table):null;const registry=t?await registryStats(s.module,t.table):null;const probe=shouldProbe?await probeApi(effective.api_url):null;out.push({module:s.module,type_source:s.type_source,libelle:s.libelle,project_slug:s.project_slug,form_ref:formRefFromApiUrl(s.api_url),parent_form_ref:new URL(effective.api_url).searchParams.get("parent_form_ref"),branch_ref:new URL(effective.api_url).searchParams.get("branch_ref"),effective_api_url:effective.api_url,table:t?.table||null,donnees_exploitables:c.count,relation_parent_enfant:relation,registre_parent:registry,db_error:c.error,probe});}return NextResponse.json({ok:true,mode:auth.mode,engine:"v5.2.2",supabase:hasSupabaseAdminEnv(),environment:getSupabaseAdminEnvStatus(),cronSecretConfigured:Boolean(process.env.CRON_SECRET||process.env.SYNC_SECRET),sources:out});}
