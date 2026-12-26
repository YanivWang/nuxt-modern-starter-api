/**
 * 文件职责：Nuxt revalidate Adapter 单元测试。
 * 覆盖新闻路径生成、已配置时的请求体与请求头，以及未配置时静默跳过。
 */
import { logger } from "../../../src/utils/logger.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createNuxtContentRevalidator,
  getNewsRevalidatePaths,
} from "../../../src/infrastructure/revalidation/nuxt-content-revalidator.js";

describe("nuxt content revalidation adapter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it("only requests the configured paths and reports failed delivery", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => logger);
    const send = vi.fn().mockResolvedValueOnce({ ok: false, status: 503 }).mockRejectedValueOnce(new Error("offline"));
    vi.stubGlobal("fetch", send);
    const notifier = createNuxtContentRevalidator({
      url: "http://localhost/callback",
      secret: "test",
      roots: ["/articles", "/articles"],
    });
    notifier.revalidateNews("item");
    notifier.revalidateNews("item");
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(2));
    expect(warn).toHaveBeenCalledWith("revalidate_failed", { status: 503 });
    expect(send.mock.calls[0][1].body).toBe(JSON.stringify({ paths: ["/articles", "/articles/item"] }));
  });

  it("returns localized news paths for a slug", () => {
    expect(getNewsRevalidatePaths("starter-release")).toEqual([
      "/news",
      "/news/starter-release",
      "/en/news",
      "/en/news/starter-release",
    ]);
  });

  it("posts revalidation requests when configured", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, text: async () => "" });
    vi.stubGlobal("fetch", fetchMock);
    createNuxtContentRevalidator({
      url: "http://localhost:3000/api/revalidate",
      secret: "test-secret",
    }).revalidateNews("demo");

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith("http://localhost:3000/api/revalidate", {
        method: "POST",
        signal: expect.any(AbortSignal),
        headers: { "content-type": "application/json", "x-revalidate-secret": "test-secret" },
        body: JSON.stringify({ paths: ["/news", "/news/demo", "/en/news", "/en/news/demo"] }),
      });
    });
    vi.unstubAllGlobals();
  });

  it("skips revalidation when configuration is absent", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    createNuxtContentRevalidator({}).revalidateNews("demo");
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
