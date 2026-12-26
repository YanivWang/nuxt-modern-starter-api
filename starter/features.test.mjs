import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { configure } from "./config.mjs";
import test from "node:test";
import { migrations, render, selectFeatures, includeFile } from "./features.mjs";

test("options cannot implicitly enable public writes or example features", () => {
  const read = selectFeatures(["news", "roles"]);
  assert.equal(read.has("news-write"), false);
  assert.deepEqual(selectFeatures(["nuxt"]).modules, ["news", "news-write", "nuxt", "roles"]);
  for (const invalid of ["example", "files", "editor", "pricing", "typo", "constructor"]) {
    assert.throws(() => selectFeatures([invalid]), /未知模块/);
  }
  assert.equal(includeFile("src/modules/content/pricing.ts", read), false);
  assert.equal(includeFile("src/modules/content/ports/content-revalidator.port.ts", read), false);
  assert.equal(includeFile("src/modules/workspace/index.ts", read), false);
});

test("isolates baseline identities by project and selected table structure", () => {
  const id = (name, features) => migrations(name, selectFeatures(features))[0].id;
  assert.notEqual(id("demo"), id("other"));
  assert.notEqual(id("demo"), id("demo", ["profile"]));
  assert.notEqual(id("demo"), id("demo", ["news"]));
  assert.equal(id("demo"), id("demo", ["images"]));
});

test("nested blocks cannot leak their contents and invalid annotations fail", () => {
  const select = selectFeatures(["news"]);
  const source = "core\n// @starter news\nread\n// @starter news-write\nwrite\n// @end\n// @end";
  assert.equal(render(source, select, "fixture"), "core\nread");
  for (const invalid of ["// @end", "// @starter news", "// @starter typo\n// @end", "import x // @only image"]) {
    assert.throws(() => render(invalid, select, "fixture"));
  }
});

test("port overrides do not rewrite other endpoints with matching default values", () => {
  for (const port of [3000, 2023, 25000]) {
    const config = (path) =>
      configure(path, readFileSync(new URL("../" + path, import.meta.url), "utf8"), "demo", selectFeatures(), port);
    const env = config(".env.example");
    assert.ok(env.includes(`\nPORT=${port + 4}\n`));
    assert.ok(env.includes(`\nGATEWAY_HOST_PORT=${port}\n`));
    const spec = config("src/openapi.ts");
    assert.ok(spec.includes("127.0.0.1:" + port + '"'));
    assert.ok(spec.includes("127.0.0.1:" + (port + 4) + '"'));
  }
});
