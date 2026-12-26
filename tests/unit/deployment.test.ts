import { readFileSync } from "node:fs";
import path from "node:path";

import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

import { projectRoot } from "../../src/utils/projectRoot.js";

const read = (file: string) => readFileSync(path.join(projectRoot, file), "utf8");

describe("deployment configuration", () => {
  it("uses a dedicated Redis database in the same CI step that runs integration tests", () => {
    const ci = yaml.load(read(".github/workflows/ci.yml")) as {
      jobs: { quality: { steps: { run?: string; env?: Record<string, string> }[] } };
    };
    const step = ci.jobs.quality.steps.find(({ run }) => run === "pnpm run check");
    const address = step?.env?.REDIS_URL;
    expect(address).toBeDefined();
    expect(new URL(address!).pathname).toMatch(/^\/[1-9]\d*$/);
  });

  it("selects production explicitly when running the compiled migrations outside Compose", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    const command = pkg.scripts["db:migrate:prod"].split(/\s+/);
    expect(command).toEqual(expect.arrayContaining(["NODE_ENV=production", "APP_ENV=production"]));
    expect(command.slice(-3)).toEqual(["node", "dist/migrate.js", "up"]);
  });

  it("runs migrations against the Compose database before starting the matching API image", () => {
    const {
      services: { api, migrate },
    } = yaml.load(read("docker/docker-compose.yaml")) as {
      services: { api: { image: string }; migrate: unknown };
    };
    expect(api.image).toBeTruthy();
    expect(migrate).toMatchObject({
      image: api.image,
      command: ["node", "dist/migrate.js", "up"],
      environment: { APP_ENV: "production", NODE_ENV: "production", DB_HOST: "mysql" },
      depends_on: { mysql: { condition: "service_healthy" } },
    });
    expect(api).toMatchObject({ depends_on: { migrate: { condition: "service_completed_successfully" } } });
  });
});
