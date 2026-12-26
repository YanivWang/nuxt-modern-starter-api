import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import yaml from "js-yaml";

import { packageFor } from "./config.mjs";
import { selectFeatures } from "./features.mjs";
import { lockfileFor } from "./lockfile.mjs";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const source = read("pnpm-lock.yaml");
const original = yaml.load(source);

for (const features of [[], ["images"], ["chunks"]]) {
  test(`preserves locked resolutions for ${features[0] ?? "base"} and drops unused packages`, () => {
    const selection = selectFeatures(features);
    const pkg = packageFor(JSON.parse(read("package.json")), "demo", selection);
    const next = yaml.load(lockfileFor(source, pkg));
    assert.deepEqual(next.settings, original.settings);
    for (const group of ["dependencies", "devDependencies"]) {
      const entries = next.importers["."][group];
      assert.deepEqual(Object.keys(entries).sort(), Object.keys(pkg[group]).sort());
      for (const [name, entry] of Object.entries(entries)) {
        assert.deepEqual(entry, original.importers["."][group][name]);
      }
    }
    for (const group of ["packages", "snapshots"]) {
      const ids = Object.keys(next[group]);
      assert.ok(ids.length > 0 && ids.length < Object.keys(original[group]).length);
      for (const id of ids) assert.deepEqual(next[group][id], original[group][id]);
      assert.equal(
        ids.some((id) => id.startsWith("vitepress@")),
        false,
      );
      for (const name of ["multer", "@types/multer"]) {
        assert.equal(
          ids.some((id) => id.startsWith(name + "@")),
          selection.has("files"),
        );
      }
    }
  });
}

const manifest = { dependencies: { app: "^1" } };
function fixture() {
  return {
    lockfileVersion: "9.0",
    importers: { ".": { dependencies: { app: { specifier: "^1", version: "1.0.0(peer@2.0.0)" } } } },
    packages: { "app@1.0.0": {}, "peer@2.0.0": {}, "helper@1.0.0": {}, "native@1.0.0": {} },
    snapshots: {
      "app@1.0.0(peer@2.0.0)": {
        dependencies: { peer: "2.0.0", alias: "helper@1.0.0" },
        optionalDependencies: { native: "1.0.0" },
      },
      "app@1.0.0(peer@3.0.0)": {},
      "peer@2.0.0": {},
      "helper@1.0.0": { dependencies: { app: "1.0.0(peer@2.0.0)" } },
      "native@1.0.0": { optional: true },
    },
  };
}
test("keeps reachable peer contexts, aliases, cycles and platform-specific optional dependencies", () => {
  const input = fixture();
  const result = yaml.load(lockfileFor(yaml.dump(input), manifest));
  delete input.snapshots["app@1.0.0(peer@3.0.0)"];
  assert.deepEqual(result, input);
});
test("fails closed on manifest drift, missing metadata, missing snapshots or unsupported formats", () => {
  const input = fixture();
  assert.throws(() => lockfileFor(yaml.dump(input), { dependencies: { app: "^2" } }), /依赖声明与锁文件不一致 app/);
  delete input.packages["native@1.0.0"];
  assert.throws(() => lockfileFor(yaml.dump(input), manifest), /缺少包信息 native@/);
  delete input.snapshots["helper@1.0.0"];
  assert.throws(() => lockfileFor(yaml.dump(input), manifest), /缺少依赖快照 alias@/);
  assert.throws(() => lockfileFor("lockfileVersion: '8.0'", manifest), /pnpm v9/);
});
