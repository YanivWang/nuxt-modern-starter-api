import { describe, expect, it } from "vitest";
import { serializeError } from "../../../src/utils/logger.js";
import { internalError } from "../../../src/shared/errors/app-error.js";

describe("error log data minimization", () => {
  it("keeps categories and locations without JSON, SQL, bound values or nested messages", () => {
    const marker = "private-log-marker";
    const driver = Object.assign(new Error("Data too long: " + marker), {
      code: "ER_DATA_TOO_LONG",
      errno: 1406,
      sql: marker,
      parameters: [marker],
    });
    const db = Object.assign(new Error(marker), {
      name: "SequelizeDatabaseError",
      parent: driver,
      original: driver,
      sql: marker,
    });
    const parse = Object.assign(new SyntaxError("bad JSON " + marker + "\n    at " + marker + ":1:2"), {
      body: marker,
      type: "entity.parse.failed",
      statusCode: 400,
    });
    const logged = serializeError(internalError("business: " + marker, db));
    expect(logged).toMatchObject({
      name: "AppError",
      code: "INTERNAL",
      cause: { name: "SequelizeDatabaseError", cause: { code: "ER_DATA_TOO_LONG", errno: 1406 } },
    });
    expect(serializeError(parse)).toMatchObject({
      type: "entity.parse.failed",
      statusCode: 400,
      frames: expect.any(Array),
    });
    expect(
      JSON.stringify([logged, serializeError(parse), serializeError({ body: marker }), serializeError(marker)]),
    ).not.toContain(marker);
  });
});
