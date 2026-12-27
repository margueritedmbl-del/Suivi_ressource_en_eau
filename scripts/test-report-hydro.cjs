// Tests locaux des routes réelles. Les chargements distants sont simulés.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const XLSX = require("xlsx");
const { NextRequest } = require("next/server");
const cache = new Map();
function load(file) {
  const key = path.resolve(file);
  if (cache.has(key)) return cache.get(key);
  const m = { exports: {} };
  const js = ts.transpileModule(fs.readFileSync(key, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const resolve = (name) => {
    if (name in mocks) return mocks[name];
    if (!name.startsWith("@/") && !name.startsWith(".")) return require(name);
    const p = name.startsWith("@/") ? path.resolve(name.slice(2)) : path.resolve(path.dirname(key), name);
    return p.endsWith(".json") ? require(p) : load(p + ".ts");
  };
  new Function("require", "module", "exports", js)(resolve, m, m.exports);
  cache.set(key, m.exports);
  return m.exports;
}
const mocks = {};
const { quality, piezoSummary, rainSummary, reportRows, reportParams } = load("lib/report-hydro.ts");
const { inside, restorationShare } = load("lib/report-basin.ts");
const registry = load("lib/network-registry.ts");
const refs = require("../public/data/referentiels/piezometres_reference.json");
const p = load("lib/permissions.ts");
const first = registry.NETWORK_STATIONS.piezometrie[0],
  second = registry.NETWORK_STATIONS.piezometrie[3];
function readings(values, station = first) {
  return values.map((v, i) => ({
    code_site: station.code,
    code_court: station.shortCode,
    commune: station.commune,
    nom_site: station.locality,
    date_observation: "2025-08-" + String(i + 1).padStart(2, "0"),
    latitude: 13.02,
    longitude: -7.55,
    niveau_statique: v,
  }));
}
for (const [periode, start] of [
  ["mensuel", "2025-08-01"],
  ["trimestriel", "2025-07-01"],
  ["annuel", "2025-01-01"],
]) {
  const params = reportParams(new URLSearchParams({ periode }), new Date("2025-08-12T12:00:00Z"));
  assert.equal(params.get("start"), start);
  assert.equal(params.get("end"), "2025-08-12");
}
const calc = (rows) => piezoSummary(quality(rows, "piezometrie"));
for (const [values, delta, rate] of [
  [[], null, null],
  [[10], null, null],
  [[10, 8], 2, 20],
  [[8, 10], -2, -25],
  [[10, 9, 8], 2, 20],
  [[0, 0], 0, null],
  [[0, 2], -2, null],
  [[5, 5], 0, 0],
]) {
  const m = calc(readings(values).reverse());
  assert.equal(m.evolution, delta);
  assert.equal(m.taux, rate);
  assert.equal(m.moyenneCommunes, rate);
}
const a = readings([10, 9, 8]),
  b = readings([10], second);
assert.equal(calc([...a, ...b]).taux, 20);
assert.equal(calc([...a, ...b]).moyenneCommunes, 20);
const two = calc([...a, ...readings([8, 10], second)]);
assert.equal(two.taux, 2);
assert.equal(two.moyenneCommunes, -2.5);
assert.equal(calc([...a, a[0]]).taux, 20);
assert.equal(calc([...a, { ...a[0], niveau_statique: 11 }]).stations[0].mesures, 2);
assert.equal(calc([...a, { ...a[0], niveau_statique: 11 }]).stations[0].initial, 9);
assert.equal(calc(readings([10, 9, 8, 7, 35])).stations[0].mesures, 4);
assert.equal(calc(readings([10, -1, 1000])).stations[0].mesures, 1);
assert.equal(
  calc([
    { ...a[0], date_observation: "2025-02-30" },
    { ...a[0], date_observation: "2999-01-01" },
  ]).stations.length,
  0,
);
for (const r of refs) {
  const s = registry.stationMetaByCode("piezometrie", r.code);
  assert(s);
  assert.equal(s.commune, r.commune);
  assert.equal(
    reportRows(readings([10], s), new URLSearchParams({ communes: r.commune, stations: r.code })).length,
    1,
  );
}
assert.equal(refs.length, 20);
const rain = [
  { ...a[0], pluie_24h_mm: 10 },
  { ...b[0], pluie_24h_mm: 20 },
];
const rainStats = rainSummary(quality([...rain, rain[0]], "pluviometrie"));
assert.equal(rainStats.total, 15);
assert.equal(rainStats.rainyDays, 1);
assert.equal(rainStats.monthly[0].value, 15);
const limni = ["07:00", "18:00"].map((h, i) => ({ ...a[0], heure_observation: h, hauteur_eau: 10 + i }));
assert.equal(quality(limni, "limnimetrie").filter((r) => r.__usable).length, 2);
for (const heights of [
  [10, 10],
  [10, 11],
]) {
  const periods = ["Matin", "Soir"].map((periode, i) => ({ ...a[0], periode, hauteur_eau: heights[i] }));
  const data = quality([...periods, { ...periods[0], periode: " MATIN " }], "limnimetrie");
  assert.deepEqual(
    data.map((r) => r.__status),
    ["Validée", "Validée", "Doublon"],
  );
}
const rect = (a, b) => [
  [a, a],
  [b, a],
  [b, b],
  [a, b],
  [a, a],
];
const mask = { type: "Polygon", coordinates: [rect(0, 4), rect(1, 3)] };
assert(!inside([2, 2], mask));
assert(inside([0.5, 0.5], mask));
assert.equal(restorationShare({ type: "Polygon", coordinates: [rect(1.5, 2.5)] }, mask), 0);
assert(Math.abs(restorationShare({ type: "Polygon", coordinates: [rect(0, 4)] }, mask) - 0.75) < 0.001);

let actor = p.ROLE_ADMIN;
mocks["@/lib/auth-server"] = {
  requireApiRole: async (req, roles) =>
    roles.includes(actor)
      ? { ctx: { role: actor } }
      : { response: new Response("", { status: actor ? 403 : 401 }) },
};
mocks["@/services/points-eau/analytics"] = {};
const rows = { piezometrie: [...a, ...b], pluviometrie: rain, limnimetrie: limni };
mocks["@/lib/hydro-data"] = {
  loadHydroRows: async (m) => ({ rows: rows[m], historicalRows: rows[m], futureRows: [], rejected: 0 }),
  loadOfficialStations: async () => [],
};
global.fetch = async () => new Response("", { status: 503 });
function get(endpoint, params = {}) {
  const req = new NextRequest(
    "http://localhost/api/" + endpoint + "?" + new URLSearchParams({ module: "piezometrie", ...params }),
  );
  return load("app/api/" + endpoint + "/route.ts").GET(req);
}
const decision = "reports/export-v5-decision",
  pro = "reports/export-v5-pro",
  v4 = "reports/export-v4",
  source = "reports/export-v5";
const sheet = (buf, i = 0) => {
  const wb = XLSX.read(buf, { type: "buffer" });
  return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[i]]);
};
async function run() {
  for (const ep of [decision, pro, source, v4, "dashboard/module"]) {
    actor = null;
    assert.equal((await get(ep)).status, 401);
    actor = p.ROLE_PUBLIC;
    assert.equal((await get(ep)).status, 403);
    actor = p.ROLE_ADMIN;
    assert.equal((await get(ep, { start: "2025-10-10", end: "2025-01-01" })).status, 400);
  }
  for (const ep of ["reports/export", "reports/export-v2"]) {
    actor = null;
    assert.equal((await get(ep)).status, 401);
    actor = p.ROLE_DNH;
    assert.equal((await get(ep, { public: "1" })).status, 403);
    assert.equal((await get(ep, { module: "sous_bassin", sb: "102" })).status, 403);
    const response = await get(ep, {
      format: "csv",
      start: "2025-08-02",
      end: "2025-08-03",
      site: first.code,
    });
    assert.equal(response.status, 200);
    assert.equal((await response.text()).split("\n").length, 3);
  }
  actor = p.ROLE_DNH;
  for (const ep of [decision, source, v4])
    assert.equal((await get(ep, { module: "sous_bassin", sb: "102", format: "csv" })).status, 403);
  const dash = await (await get("dashboard/module")).json();
  assert.equal(dash.stats.taux_global_stations_pct, 20);
  assert.equal(dash.stats.taux_moyen_communes_pct, 20);
  const args = {
    format: "csv",
    commune: first.commune,
    site: first.code,
    start: "2025-08-02",
    end: "2025-08-03",
  };
  for (const ep of [decision, v4, source]) {
    const value = await (await get(ep, { ...args, scope: "source" })).text();
    assert.equal(value.split("\n").length, 3);
    assert(!value.includes(second.code));
    assert(!value.includes("2025-08-01"));
  }
  const brief = await get(pro, { format: "pdf", brief: "1" });
  assert.equal(brief.status, 200);
  const bytes = Buffer.from(await brief.arrayBuffer());
  assert.equal(bytes.toString("latin1").split("/Type /Page\n").length - 1, 1);
  if (process.env.PSORE_TEST_OUTPUT)
    fs.writeFileSync(path.join(process.env.PSORE_TEST_OUTPUT, "brief.pdf"), bytes);
  const kpis = sheet(Buffer.from(await (await get(decision, { format: "xlsx" })).arrayBuffer()));
  assert.equal(kpis.find((k) => k.Indicateur === "Taux global pondéré (%)").Valeur, 20);
  for (const module of Object.keys(rows))
    for (const format of ["csv", "xlsx", "docx", "pdf"]) {
      const ep = ["csv", "xlsx"].includes(format) ? decision : pro;
      const res = await get(ep, { module, format });
      assert.equal(res.status, 200, module + " " + format);
      const buf = Buffer.from(await res.arrayBuffer());
      if (format === "csv") assert(buf.toString().includes("Station"));
      if (format === "xlsx") assert(sheet(buf).length);
      if (format === "docx")
        assert(XLSX.CFB.read(buf, { type: "buffer" }).FullPaths.some((p) => p.endsWith("word/document.xml")));
      if (format === "pdf") assert.equal(buf.subarray(0, 4).toString(), "%PDF");
      if (process.env.PSORE_TEST_OUTPUT)
        fs.writeFileSync(path.join(process.env.PSORE_TEST_OUTPUT, module + "." + format), buf);
    }
  actor = p.ROLE_SUPER_ADMIN;
  for (const [sb, n, ha] of [
    ["98", 1, 6.70348],
    ["102", 351, 3013.07345],
  ]) {
    const r = await get(decision, { module: "sous_bassin", sb, format: "xlsx" });
    assert.equal(r.status, 200);
    const data = sheet(Buffer.from(await r.arrayBuffer()))[0];
    assert.equal(data.Sites_restaures, n);
    if (sb === "102") {
      assert.equal(data.Evolution_nappe_pct, 20);
      const filtered = await get(decision, {
        module: "sous_bassin",
        sb,
        format: "xlsx",
        start: "2025-08-02",
        commune: "all",
      });
      const slice = sheet(Buffer.from(await filtered.arrayBuffer()))[0];
      assert.equal(slice.Sites_restaures, n);
      assert(Math.abs(slice.Evolution_nappe_pct - 100 / 9) < 0.0001);
      assert.match(slice.Qualite_piezo, /2 sur 2/);
      const dry = await get(decision, { module: "sous_bassin", sb, format: "xlsx", end: "2025-07-01" });
      const empty = sheet(Buffer.from(await dry.arrayBuffer()))[0];
      assert.equal(empty.Evolution_nappe_pct, undefined);
      assert.equal(empty.Sites_restaures, n);
    }
    assert(Math.abs(data.Surface_restauree_ha - ha) < 0.01, JSON.stringify(data));
    console.log(sb, n, data.Surface_restauree_ha);
  }
  assert.equal((await get(decision, { module: "sous_bassin", sb: "99999" })).status, 404);
  for (const format of ["pdf", "docx", "csv"]) {
    const res = await get(decision, { module: "sous_bassin", sb: "102", format });
    assert.equal(res.status, 200);
    const bytes = Buffer.from(await res.arrayBuffer());
    assert(bytes.length > 0);
    if (process.env.PSORE_TEST_OUTPUT)
      fs.writeFileSync(path.join(process.env.PSORE_TEST_OUTPUT, "SB102." + format), bytes);
  }
  const input = Array.from({ length: 1003 }, (_, i) => ({ ...a[0], id: i, code_piezo: first.code }));
  const reads = [];
  const admin = {
    from(table) {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        maybeSingle() {
          return { data: null };
        },
        order() {
          return this;
        },
        range(lo, hi) {
          if (table !== "observations_piezo") return { data: [] };
          reads.push(lo);
          return { data: input.slice(lo, Math.min(hi + 1, lo + 400)) };
        },
      };
    },
  };
  mocks["@/lib/supabase-admin"] = { hasSupabaseAdminEnv: () => true, supabaseAdmin: admin };
  const loaded = await load("lib/hydro-data.ts").loadHydroRows("piezometrie");
  assert.equal(loaded.rows.length, 1003);
  assert.deepEqual(reads, [0, 400, 800, 1003]);
  console.log(
    "OK — rapports, droits, filtres, 20 références, SB-98/102, pagination de 1 003 lignes simulées.",
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
