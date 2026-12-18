import { NextRequest } from "next/server";
import { gunzipSync } from "node:zlib";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { requireApiRole } from "@/lib/auth-server";
import { ACCESS_MATRIX, canAccessOuvrages } from "@/lib/permissions";
import { observations } from "@/services/atlas/observations";
import geology from "@/services/atlas/bgs.json";
import terrain from "@/services/atlas/terrain.json";
import admin from "@/services/atlas/admin.json";
import fonds from "@/services/atlas/fonds.json";
import dem from "@/services/atlas/dem.json";
import leaflet from "@/services/atlas/leaflet.json";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const unpack = (value:string) => JSON.parse(gunzipSync(Buffer.from(value,"base64")).toString());
const literal = (v:unknown) => JSON.stringify(v).replace(/</g,"\\u003c");

export async function GET(req:NextRequest){
  const auth = await requireApiRole(req,ACCESS_MATRIX.privateMap);
  if(auth.response) return auth.response;
  const date=new Date().toISOString();
  const [template,...networks]=await Promise.all([
    readFile(join(process.cwd(),"services/atlas/modele.html"),"utf8"),
    observations("pluviometrie",date.slice(0,10)),
    observations("piezometrie",date.slice(0,10)),
    observations("limnimetrie",date.slice(0,10))
  ]);
  const layers=unpack(terrain);
  if(canAccessOuvrages(auth.ctx.role)) Object.assign(layers,unpack(admin));
  const [style,script]=unpack(leaflet);
  let profiles:unknown = {};
  try {
    const encoded=process.env.PSORE_COUPE_V1_GZ;
    if(encoded) profiles=unpack(encoded);
  } catch { console.warn("Atlas : coupes illisibles"); }
  let study:unknown = null;
  if(canAccessOuvrages(auth.ctx.role)){
    const compressed=process.env.PSORE_ETUDES_V1_GZ;
    if(compressed) try { study=unpack(compressed); }
    catch { console.warn("Atlas : études illisibles"); }
  }
  let lab:unknown = null;
  if(canAccessOuvrages(auth.ctx.role)){
    const raw=process.env.PSORE_LAB_V1_GZ;
    if(raw) try { lab=unpack(raw); }
    catch { console.warn("Atlas : fiches de laboratoire illisibles"); }
  }
  let sigma:unknown = null;
  if(canAccessOuvrages(auth.ctx.role)){
    const raw=process.env.PSORE_SIGMA_V1_GZ;
    if(raw) try { sigma=unpack(raw); }
    catch { console.warn("Atlas : archives SIGMA illisibles"); }
  }
  const payload="const D="+literal(layers)+",images="+literal(unpack(fonds))+
    ",dem="+literal(unpack(dem))+",networks="+literal(networks)+",generated="+literal(date)+",profilesData="+literal(profiles)+",geologyData="+literal(geology)+",study="+literal(study)+",labData="+literal(lab)+",sigmaData="+literal(sigma)+";";
  const html=template.replace("LEAFSTYLE",()=>style).replace("LEAFJS",()=>script).replace("DATAJS",()=>payload);
  return new Response(html,{headers:{
    "Content-Type":"text/plain; charset=utf-8","Cache-Control":"private, no-store",
    "X-Content-Type-Options":"nosniff","Vary":"Authorization"
  }});
}
