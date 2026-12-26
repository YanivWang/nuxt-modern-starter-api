import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { database } from "../../src/db/index.js";
import { migrator } from "../../src/db/migrator.js";

describe("migration identity", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  it("clears historical and current IDs together when reverting a migration", async () => {
    const meta = database.sequelize.model("SequelizeMeta");
    vi.spyOn(meta, "sync").mockResolvedValue(meta.build());
    const remove = vi.spyOn(meta, "destroy").mockResolvedValue(1);
    await migrator.options.storage!.unlogMigration({
      name: "version.js",
      context: database.sequelize.getQueryInterface(),
    });
    expect(remove).toHaveBeenCalledWith({ where: { name: ["version.js", "version.ts"] } });
  });

  it("uses the same IDs for TypeScript, compiled JavaScript and historical metadata", async () => {
    const meta = database.sequelize.model("SequelizeMeta");
    vi.spyOn(meta, "sync").mockResolvedValue(meta.build());
    const rows = vi.spyOn(meta, "findAll").mockResolvedValue([]);
    const all = await migrator.pending();
    expect(all.length).toBeGreaterThan(0);
    expect(all.every((m) => m.name.endsWith(".js") && path.basename(m.path!, ".ts") + ".js" === m.name)).toBe(true);
    for (const ext of [".ts", ".js"]) {
      rows.mockResolvedValue(all.map(({ name }) => meta.build({ name: name.replace(/\.js$/, ext) })));
      expect(await migrator.pending()).toEqual([]);
      expect(await migrator.executed()).toEqual(all);
    }
  });
});
