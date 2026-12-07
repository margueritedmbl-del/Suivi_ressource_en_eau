const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");

const source = fs.readFileSync("services/epicollect/client.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
const client = {};
new Function("exports", compiled.outputText)(client);

function page(ids, meta, links = {}) {
  return { data: { entries: ids.map(ec5_uuid => ({ ec5_uuid })) }, meta, links };
}

async function collect(pages) {
  let index = 0;
  global.fetch = async url => {
    assert.equal(new URL(url).pathname, "/entries");
    return new Response(JSON.stringify(pages[index++]));
  };
  return client.fetchEpicollectEntries("https://example.invalid/entries?form_ref=a", { perPage: 2 });
}

async function test() {
  const complete = await collect([
    page(["a", "b"], { current_page: 1, last_page: 2, total: 3 }, { next: "?form_ref=a&page=2" }),
    page(["c"], { current_page: 2, last_page: 2, total: 3 }),
  ]);
  assert.equal(complete.entries.length, 3);
  await assert.rejects(collect([page(["a"], { total: 2 })]), /incomplète/);
  await assert.rejects(collect([page(["a", "a"], { current_page: 1, last_page: 1, total: 2 })]), /UUID/);
  console.log("OK : pagination relative, total incomplet et UUID répété.");
}
test().catch(error => { console.error(error); process.exitCode = 1; });
