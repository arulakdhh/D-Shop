const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const read = f => fs.readFileSync(path.join(root, f), "utf8");

test("every app script is valid JavaScript", () => {
  for (const f of ["ledger.js", "app.js", "admin.js", "sw.js", "firebase-config.js"]) assert.doesNotThrow(() => new vm.Script(read(f), { filename: f }), f);
});

test("index.html loads ledger.js before app.js and admin.js", () => {
  const h = read("index.html");
  const i = n => h.indexOf(`src="${n}`);
  assert.ok(i("ledger.js") > 0 && i("ledger.js") < i("app.js") && i("app.js") < i("admin.js"));
});

test("offline cache lists the same script versions as index.html", () => {
  const h = read("index.html"), sw = read("sw.js");
  for (const m of h.matchAll(/src="((?:ledger|app|admin|firebase-config)\.js\?v=\d+)"/g)) assert.ok(sw.includes("./" + m[1]), m[1] + " missing in sw.js");
});

test("statement and GST screens are routed", () => {
  assert.match(read("app.js"), /statement: \(\) => window\.DSLedger\.statementHtml/);
  assert.match(read("app.js"), /data-again/); assert.match(read("admin.js"), /orderWaText/);
  const a = read("admin.js");
  assert.match(a, /gst: \(\) => window\.DSLedger\.gstHtml\(\)/);
  assert.match(a, /\["gst", "GST summary"/);
});
