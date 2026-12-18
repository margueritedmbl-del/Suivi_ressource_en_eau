const assert=require("node:assert/strict");
const fs=require("node:fs"),ts=require("typescript");
const mocks={};
function load(file){
 const m={exports:{}};
 const js=ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
 new Function("require","module","exports",js)(id=>mocks[id]??require(id.startsWith("@/")?process.cwd()+id.slice(1):id),m,m.exports);
 return m.exports;
}
const perm=mocks["@/lib/permissions"]=load("lib/permissions.ts");
const {NETWORK_STATIONS}=mocks["@/lib/network-registry"]=load("lib/network-registry.ts");
const code=NETWORK_STATIONS.pluviometrie[0].code;
const row={code_site:code,date_observation:"2025-03-10",rain:0,observateur:"PRIVATE_COLLECTOR"};
mocks["@/lib/hydro-data"]={
 HYDRO_CFG:{pluviometrie:{valueField:"rain"},piezometrie:{valueField:"depth"},limnimetrie:{valueField:"stage"}},
 loadHydroRows:async m=>{
   if(m==="limnimetrie")throw Error("offline");
   return {source:"test",rows:m==="pluviometrie"?[row,row,{...row,rain:-1},{...row,rain:2,date_observation:"2025-02-30"},{...row,rain:8,date_observation:"2999-01-01"}]:[]};
 },
 loadOfficialStations:async m=>m==="pluviometrie"?[{code_site:code,longitude:-7.5,latitude:13.1}]:[]
};
mocks["@/lib/auth-server"]={requireApiRole:async(req,allowed)=>allowed.includes(req.role)?{ctx:{role:req.role}}:{response:new Response("",{status:req.role?403:401})}};
const svc=mocks["@/services/atlas/observations"]=load("services/atlas/observations.ts");
const {GET}=load("app/api/map/atlas/route.ts");
(async()=>{
 const data=await svc.observations("pluviometrie","2026-01-01");
 assert.deepEqual(data.series[0].readings.map(x=>x.value),[0]);
 assert.equal((await GET({})).status,401);
 assert.equal((await GET({role:perm.ROLE_COLLECTEUR})).status,403);
 for(const role of [perm.ROLE_DNH,perm.ROLE_ADMIN,perm.ROLE_SUPER_ADMIN]){
  const res=await GET({role});assert.equal(res.status,200);
  assert.match(res.headers.get("cache-control"),/no-store/);
  const html=await res.text();
  assert(!html.includes("PRIVATE_COLLECTOR"));
  const layers=JSON.parse(html.split("const D=")[1].split(",images=")[0]);
  for(const k of ['restaurations','barrages','agr','forages'])assert.equal(!!layers[k],role!==perm.ROLE_DNH);
  assert.equal(layers.sous_bassins.features.length,18);
  assert.equal(layers.inventaire.features.length,484);
  assert.equal(layers.piezometres.features.length,20);
  if(process.env.ATLAS_FIXTURES)fs.writeFileSync(process.env.ATLAS_FIXTURES+"/"+(role===perm.ROLE_DNH?"dnh":"admin")+".html",html);
 }
 process.env.PSORE_SIGMA_V1_GZ=require("node:zlib").gzipSync(JSON.stringify([{code_pem:"SIGMA_TEST_ONLY"}])).toString("base64");
 const marker="TEST_PRIVATE_STUDY";
 process.env.PSORE_ETUDES_V1_GZ=require("node:zlib").gzipSync(JSON.stringify({marker})).toString("base64");
 process.env.PSORE_LAB_V1_GZ=require("node:zlib").gzipSync(JSON.stringify({lab:"SYNTHETIC_LAB"})).toString("base64");
 for(const role of [perm.ROLE_DNH,perm.ROLE_ADMIN,perm.ROLE_SUPER_ADMIN]){
  const html=await (await GET({role})).text();
  assert.equal(html.includes("SYNTHETIC_LAB"),role!==perm.ROLE_DNH);
  assert.equal(html.includes("SIGMA_TEST_ONLY"),role!==perm.ROLE_DNH);
  assert.equal(html.includes(marker),role!==perm.ROLE_DNH);
 }
 console.log("OK Atlas – droits, filtres, anonymisation et couches sur jeux simulés");
})().catch(e=>{console.error(e);process.exitCode=1});
