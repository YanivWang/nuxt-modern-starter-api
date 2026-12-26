/**
 * 文件职责：公开内容 API 集成测试。
 */
import { Op } from "sequelize";
import request from "supertest";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  createTestRuntime,
  promoteToAdmin,
  resetRedisState,
  startTestServer,
  stopTestServer,
} from "./support/test-runtime.js";

import type { AppRuntime } from "../../src/runtime.js";
import type { Server } from "node:http";

let server: Server;
let runtime: AppRuntime;

/** 前缀是清理用的判据：afterAll 只删本套用例造出来的行，迁移种子的四篇必须留着。 */
const TEST_SLUG_PREFIX = "news-";

function uniqueSlug() {
  return `${TEST_SLUG_PREFIX}${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function uniqueUsername() {
  return `content_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

async function cleanDatabase() {
  await runtime.database.models.UserRefreshToken.destroy({ where: {} });
  await runtime.database.models.UserProfile.destroy({ where: {} });
  await runtime.database.models.User.destroy({ where: {} });
  // 新闻现在是持久化的：用例中途失败会把行留在本地测试库里，一轮轮攒下去。
  await runtime.database.models.NewsArticle.destroy({
    where: { slug: { [Op.like]: `${TEST_SLUG_PREFIX}%` } },
  });
}

async function registerAndLogin() {
  const username = uniqueUsername();
  const password = "password123";

  await request(server).post("/api/v1/register").send({ username, password }).expect(200);
  const loginRes = await request(server).post("/api/v1/login").send({ username, password }).expect(200);

  return {
    username,
    accessToken: loginRes.body.data.accessToken as string,
  };
}

describe("public content API", () => {
  beforeAll(async () => {
    runtime = createTestRuntime({ url: "http://localhost/api/revalidate", secret: "test-revalidation" });
    server = startTestServer(runtime);
    await runtime.connect();
    // 限流 / 登录失败计数 / JWT 黑名单都带 TTL 存在 Redis 里，不清理会跨运行残留
    await resetRedisState(runtime);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanDatabase().catch(() => {});
    await stopTestServer(server);
    await runtime.disconnect();
  });

  it("returns localized news list without auth", async () => {
    const zhRes = await request(server).get("/api/v1/content/news").set("Accept-Language", "zh-CN").expect(200);
    const enRes = await request(server).get("/api/v1/content/news").set("Accept-Language", "en-US").expect(200);

    expect(zhRes.body).toEqual({
      code: 200,
      message: "获取新闻列表成功",
      data: {
        articles: expect.any(Array),
        pagination: {
          total: expect.any(Number),
          limit: 20,
          offset: 0,
          hasMore: expect.any(Boolean),
        },
      },
    });
    expect(zhRes.body.data.articles.length).toBeGreaterThan(0);
    expect(zhRes.body.data.articles[0]).toEqual(
      expect.objectContaining({
        slug: expect.any(String),
        title: expect.any(String),
        description: expect.any(String),
        publishedAt: expect.any(String),
      }),
    );
    expect(zhRes.body.data.articles[0].title).not.toBe(enRes.body.data.articles[0].title);
  });

  it("pages through the news list without repeating or dropping an article", async () => {
    const firstRes = await request(server).get("/api/v1/content/news?limit=1&offset=0").expect(200);
    const secondRes = await request(server).get("/api/v1/content/news?limit=1&offset=1").expect(200);

    const total = firstRes.body.data.pagination.total as number;
    expect(total).toBeGreaterThan(1);
    expect(firstRes.body.data.articles).toHaveLength(1);
    expect(secondRes.body.data.articles).toHaveLength(1);
    // 两页拿到的不是同一篇 —— 排序不稳定的话翻页会漏掉文章，而每页各自看都是「对的」。
    expect(secondRes.body.data.articles[0].slug).not.toBe(firstRes.body.data.articles[0].slug);
    expect(firstRes.body.data.pagination).toMatchObject({ limit: 1, offset: 0, hasMore: true });

    const lastRes = await request(server).get(`/api/v1/content/news?limit=${total}&offset=0`).expect(200);
    expect(lastRes.body.data.articles).toHaveLength(total);
    expect(lastRes.body.data.pagination.hasMore).toBe(false);
  });

  it("orders ties by id across page boundaries", async () => {
    const sameTime = new Date("2026-01-01T00:00:00Z");
    const localized = { "zh-CN": "测试", "en-US": "test" };
    const { NewsArticle } = runtime.database.models;
    const rows = await NewsArticle.bulkCreate(
      [1, 2, 3].map(() => ({
        slug: uniqueSlug(),
        title: localized,
        description: localized,
        body: { "zh-CN": ["测试"], "en-US": ["test"] },
        publishedAt: "9999-12-31",
        createdAt: sameTime,
      })),
    );
    try {
      const pages = await Promise.all(
        [0, 1, 2].map((offset) => request(server).get("/api/v1/content/news").query({ limit: 1, offset }).expect(200)),
      );
      expect(pages.map((r) => r.body.data.articles[0].slug as string)).toEqual(rows.map((row) => row.slug).reverse());
    } finally {
      await NewsArticle.destroy({ where: { slug: rows.map((row) => row.slug) } });
    }
  });

  it("rejects a limit above the shared maximum instead of scanning the whole table", async () => {
    const res = await request(server).get("/api/v1/content/news?limit=100000").expect(400);
    expect(res.body.code).toBe(400);
  });

  it("returns localized news detail and 404 for unknown slug", async () => {
    const detailRes = await request(server)
      .get("/api/v1/content/news/starter-release")
      .set("Accept-Language", "zh-CN")
      .expect(200);

    expect(detailRes.body.data.article).toEqual(
      expect.objectContaining({
        slug: "starter-release",
        title: expect.any(String),
        description: expect.any(String),
        body: expect.any(Array),
        publishedAt: expect.any(String),
      }),
    );

    const missingRes = await request(server).get("/api/v1/content/news/unknown-slug").expect(404);

    expect(missingRes.body).toEqual({
      code: 404,
      message: "新闻不存在",
      data: null,
    });
  });

  it("returns localized pricing page content without auth", async () => {
    const zhRes = await request(server).get("/api/v1/content/pricing").set("Accept-Language", "zh-CN").expect(200);
    const enRes = await request(server).get("/api/v1/content/pricing").set("Accept-Language", "en-US").expect(200);

    expect(zhRes.body).toEqual({
      code: 200,
      message: "获取定价页内容成功",
      data: {
        pricing: expect.any(Object),
      },
    });
    expect(zhRes.body.data.pricing.plans).toHaveLength(3);
    expect(zhRes.body.data.pricing.plans[1]).toEqual(
      expect.objectContaining({
        key: "growth",
        featured: true,
        ctaPath: "/help",
        features: expect.any(Array),
      }),
    );
    expect(zhRes.body.data.pricing.title).not.toBe(enRes.body.data.pricing.title);
  });

  it("creates, updates, deletes news and triggers revalidation", async () => {
    // 两个字段恰好达到数据库上限时仍要能写入。
    const slug = uniqueSlug().padEnd(120, "a");
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, body: null });
    vi.stubGlobal("fetch", fetchMock);

    const { username, accessToken } = await registerAndLogin();
    await promoteToAdmin(runtime, username);

    const createPayload = {
      slug,
      title: {
        "zh-CN": "测试新闻标题",
        "en-US": "Test news title",
      },
      description: {
        "zh-CN": "测试新闻摘要",
        "en-US": "Test news summary",
      },
      body: {
        "zh-CN": ["第一段中文正文"],
        "en-US": ["First English paragraph"],
      },
      publishedAt: "2".repeat(32),
    };

    const writeNews = () =>
      request(server)
        .post("/api/v1/content/news")
        .set("Authorization", "Bearer " + accessToken);
    await writeNews()
      .send({ ...createPayload, slug: "a".repeat(121) })
      .expect(400);
    await writeNews()
      .send({ ...createPayload, publishedAt: "2".repeat(33) })
      .expect(400);
    await request(server)
      .patch("/api/v1/content/news/" + slug)
      .set("Authorization", "Bearer " + accessToken)
      .send({ publishedAt: "2".repeat(33) })
      .expect(400);
    expect(fetchMock).not.toHaveBeenCalled();
    const createRes = await request(server)
      .post("/api/v1/content/news")
      .set("Authorization", `Bearer ${accessToken}`)
      .send(createPayload)
      .expect(201);

    expect(createRes.body.data.article.slug).toBe(slug);
    // 绕过 HTTP 直接查库：证明写落到了 MySQL，而不是某个进程内数组。
    // 这条断言是这套改动的判据 —— 换回内存实现它必然红。
    const persisted = await runtime.database.models.NewsArticle.findOne({ where: { slug } });
    expect(persisted?.title["zh-CN"]).toBe("测试新闻标题");
    expect(persisted?.body["en-US"]).toEqual(["First English paragraph"]);
    expect(persisted?.publishedAt).toBe(createPayload.publishedAt);
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost/api/revalidate",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "x-revalidate-secret": "test-revalidation" }),
        body: JSON.stringify({
          paths: ["/news", `/news/${slug}`, "/en/news", `/en/news/${slug}`],
        }),
      }),
    );

    const patchRes = await request(server)
      .patch(`/api/v1/content/news/${slug}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        description: {
          "zh-CN": "更新后的摘要",
          "en-US": "Updated summary",
        },
      })
      .expect(200);

    expect(patchRes.body.data.article.description["zh-CN"]).toBe("更新后的摘要");

    await request(server)
      .delete(`/api/v1/content/news/${slug}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);

    const missingRes = await request(server).get(`/api/v1/content/news/${slug}`).expect(404);
    expect(missingRes.body.message).toBe("新闻不存在");
    await expect(runtime.database.models.NewsArticle.count({ where: { slug } })).resolves.toBe(0);
  });

  it("rejects news mutations without auth", async () => {
    await request(server)
      .post("/api/v1/content/news")
      .send({
        slug: "unauthorized-news",
        title: { "zh-CN": "x", "en-US": "x" },
        description: { "zh-CN": "x", "en-US": "x" },
        body: { "zh-CN": ["x"], "en-US": ["x"] },
        publishedAt: "2".repeat(32),
      })
      .expect(401);
  });

  it("rejects news mutations from a logged-in account that is not an admin", async () => {
    // 这几条改的是所有匿名访客都会看到的公开内容。只要「登录」就能改的话，
    // 任何人注册一个账号就能删掉全站新闻——所以必须是 403 而不是放行。
    const { accessToken } = await registerAndLogin();
    const auth = { Authorization: `Bearer ${accessToken}` };
    const slug = uniqueSlug();

    const createRes = await request(server)
      .post("/api/v1/content/news")
      .set(auth)
      .send({
        slug,
        title: { "zh-CN": "x", "en-US": "x" },
        description: { "zh-CN": "x", "en-US": "x" },
        body: { "zh-CN": ["x"], "en-US": ["x"] },
        publishedAt: "2".repeat(32),
      })
      .expect(403);
    expect(createRes.body.message).toBe("需要管理员权限");

    await request(server)
      .patch(`/api/v1/content/news/${slug}`)
      .set(auth)
      .send({ publishedAt: "2026-07-09" })
      .expect(403);
    await request(server).delete(`/api/v1/content/news/${slug}`).set(auth).expect(403);

    // 403 不能只是「拦住了响应」——被拒绝的写入不能留下任何痕迹
    await request(server).get(`/api/v1/content/news/${slug}`).expect(404);
  });
});
