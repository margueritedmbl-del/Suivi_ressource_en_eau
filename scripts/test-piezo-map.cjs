const assert = require("node:assert/strict");
const ts = require("typescript");
const fs = require("node:fs");
function load(path, deps = {}) {
  const js = ts.transpileModule(fs.readFileSync(path, "utf8"), {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true}
  }).outputText;
  const out = {};
  new Function("exports", "require", js)(out, id => deps[id] ?? require(id.replace("@/", "../")));
  return out;
}
const registry = load("lib/network-registry.ts");
const refs = require("../public/data/referentiels/piezometres_reference.json");
const {GET} = load("app/api/map/points/route.ts", {
  "@/lib/network-registry": registry,
  "@/lib/auth-server": {getAuthContext: req => req.auth},
  "@/lib/supabase-admin": {hasSupabaseAdminEnv: () => true,
    supabaseAdmin: {from: () => ({select: () => ({count: 1})})}},
  "@/lib/hydro-data": {loadOfficialStations: async mod => mod === "piezometrie"
    ? [1,1,null].map(latitude => ({code_site:"PZ-DMB-FAN-001",latitude,longitude:2}))
    : [{code_site:"other",latitude:3,longitude:4}]}
});
async function read(auth, modules="piezometrie"){
  return (await GET({auth,nextUrl:new URL("https://example.org/?detail=connected&modules="+modules)})).json();
}
(async () => {
  const {data,cartographiables} = await read(true);
  assert.equal(data.length,20);
  assert.equal(cartographiables.piezometrie,20);
  assert.equal(new Set(data.map(p=>[p.latitude,p.longitude].join())).size,20);
  for(const ref of refs){
    const station = registry.NETWORK_STATIONS.piezometrie.find(s=>s.shortCode===ref.code);
    const p = data.find(x=>x.code===station.code);
    assert.deepEqual([p.latitude,p.longitude,p.village],[ref.latitude,ref.longitude,station.locality]);
    assert.ok(p.popup_html.includes(ref.village+" ("+ref.code+")"));
    assert.equal(p.analyse_eau_disponible,undefined);
  }
  assert.deepEqual((await read(null)).data.map(p=>p.latitude),[1,1]);
  assert.deepEqual((await read(true,"pluviometrie")).data.map(p=>p.latitude),[3]);
  console.log("OK 20 implantations, infobulles, accès public et pluie");
})().catch(e=>{console.error(e);process.exitCode=1});
