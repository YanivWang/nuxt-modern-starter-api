import { describe, expect, it } from "vitest";
import { createRuntime } from "../../src/runtime.js";
import { generateOpenApiSpec } from "../../src/openapi.js";
import { API_VERSION_PREFIX } from "../../src/app.js";

type Layer = {
  regexp: RegExp;
  handle: { stack?: Layer[] };
  route?: { path: string; methods: Record<string, boolean> };
};

describe("assembled API", () => {
  it("matches every mounted business operation to the contract in both directions", () => {
    const { app } = createRuntime();
    // Express 4 的 Router 层。检查真实挂载点，不能用文档自身推导实际路由。
    const router = app._router as { stack: Layer[] };
    const mounted: string[] = [];
    for (const layer of router.stack) {
      const prefix = layer.regexp.exec(API_VERSION_PREFIX)?.[0];
      if (prefix !== API_VERSION_PREFIX) continue;
      for (const { route } of layer.handle.stack ?? []) {
        if (!route) continue;
        const routePath = route.path.replace(/:(\w+)/g, "{$1}");
        for (const method of Object.keys(route.methods)) mounted.push(`${method} ${prefix}${routePath}`);
      }
    }
    const spec = generateOpenApiSpec();
    const declared = Object.entries(spec.paths)
      .filter(([key]) => key.startsWith(API_VERSION_PREFIX + "/"))
      .flatMap(([key, methods]) => Object.keys(methods).map((method) => `${method} ${key}`));
    expect(mounted.sort()).toEqual(declared.sort());
    const schemas = spec.components.schemas;
    for (const [, name] of JSON.stringify(spec).matchAll(/"#\/components\/schemas\/([^"]+)"/g)) {
      expect(Object.hasOwn(schemas, name), name).toBe(true);
    }
    // @starter example
    expect(mounted).toHaveLength(27);
    expect(Object.keys(createRuntime().database.models)).toHaveLength(7);
    // @end
  });
});
