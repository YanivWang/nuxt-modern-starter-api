/**
 * 文件职责：产品基础域集成测试。
 * 覆盖真实工作区项目与文档 API，确保前端不再依赖本地 mock 数据。
 */
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestRuntime, resetRedisState, startTestServer, stopTestServer } from "./support/test-runtime.js";
import { DOCUMENT_CONTENT_LIMIT } from "../../src/modules/document/document.schema.js";

import type { AppRuntime } from "../../src/runtime.js";
import type { Server } from "node:http";

let server: Server;
let runtime: AppRuntime;

function uniqueUsername() {
  return `product_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

async function cleanDatabase() {
  const { Document, Project, Workspace, UserRefreshToken, UserProfile, User } = runtime.database.models;
  await Document.destroy({ where: {} });
  await Project.destroy({ where: {} });
  await Workspace.destroy({ where: {} });
  await UserRefreshToken.destroy({ where: {} });
  await UserProfile.destroy({ where: {} });
  await User.destroy({ where: {} });
}

async function registerAndLogin(username = uniqueUsername(), password = "password123") {
  await request(server).post("/api/v1/register").send({ username, password }).expect(200);
  const loginRes = await request(server).post("/api/v1/login").send({ username, password }).expect(200);

  return {
    username,
    accessToken: loginRes.body.data.accessToken as string,
    refreshToken: loginRes.body.data.refreshToken as string,
  };
}

describe("product foundation API", () => {
  beforeAll(async () => {
    runtime = createTestRuntime();
    server = startTestServer(runtime);
    await runtime.connect();
    // 限流 / 登录失败计数 / JWT 黑名单都带 TTL 存在 Redis 里，不清理会跨运行残留
    await resetRedisState(runtime);
  });

  beforeEach(async () => {
    await cleanDatabase();
  });

  afterAll(async () => {
    await cleanDatabase().catch(() => {});
    await stopTestServer(server);
    await runtime.disconnect();
  });

  it("uses the standard code/message/data response envelope", async () => {
    const username = uniqueUsername();
    const password = "password123";

    const res = await request(server).post("/api/v1/register").send({ username, password }).expect(200);

    expect(res.body).toEqual({
      code: 200,
      message: "注册成功",
      data: null,
    });
  });

  it("creates, lists, reads, and saves authenticated user projects and documents", async () => {
    const { accessToken } = await registerAndLogin();

    const createRes = await request(server)
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        title: "季度增长汇报",
        description: "真实数据库中的第一份演示文稿",
      })
      .expect(201);

    expect(createRes.body).toMatchObject({
      code: 200,
      message: "创建项目成功",
      data: {
        project: {
          title: "季度增长汇报",
          description: "真实数据库中的第一份演示文稿",
          status: "draft",
        },
        document: {
          title: "季度增长汇报",
          content: "",
        },
      },
    });

    const projectId = createRes.body.data.project.id as string;
    const documentId = createRes.body.data.document.id as string;

    const listRes = await request(server)
      .get("/api/v1/projects")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    expect(listRes.body.data.projects).toHaveLength(1);
    expect(listRes.body.data.projects[0]).toMatchObject({
      id: projectId,
      title: "季度增长汇报",
      documentId,
      status: "draft",
      accent: "blue",
    });
    // 路由表属于前端：DTO 不得再携带 editPath / previewPath 这类由后端拼出的前端路径。
    expect(listRes.body.data.projects[0]).not.toHaveProperty("editPath");
    expect(listRes.body.data.projects[0]).not.toHaveProperty("previewPath");

    const documentRes = await request(server)
      .get(`/api/v1/documents/${documentId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    expect(documentRes.body.data.document).toMatchObject({
      id: documentId,
      projectId,
      title: "季度增长汇报",
      content: "",
    });

    const saveRes = await request(server)
      .patch(`/api/v1/documents/${documentId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({
        title: "季度增长汇报 v2",
        content: "<h1>增长亮点</h1>",
      })
      .expect(200);

    expect(saveRes.body.data.document).toMatchObject({
      id: documentId,
      title: "季度增长汇报 v2",
      content: "<h1>增长亮点</h1>",
    });
  });

  it("prevents users from reading another user's document", async () => {
    const firstUser = await registerAndLogin();
    const secondUser = await registerAndLogin();

    const createRes = await request(server)
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${firstUser.accessToken}`)
      .send({ title: "私有文档" })
      .expect(201);

    const documentId = createRes.body.data.document.id as string;

    await request(server)
      .get(`/api/v1/documents/${documentId}`)
      .set("Authorization", `Bearer ${secondUser.accessToken}`)
      .expect(404);
  });

  it("updates authenticated user project title and syncs linked document title", async () => {
    const { accessToken } = await registerAndLogin();

    const createRes = await request(server)
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ title: "原始标题" })
      .expect(201);

    const projectId = createRes.body.data.project.id as string;
    const documentId = createRes.body.data.document.id as string;

    const patchRes = await request(server)
      .patch(`/api/v1/projects/${projectId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ title: "更新后的标题" })
      .expect(200);

    expect(patchRes.body).toMatchObject({
      code: 200,
      message: "更新项目成功",
      data: {
        project: {
          id: projectId,
          title: "更新后的标题",
        },
      },
    });

    const documentRes = await request(server)
      .get(`/api/v1/documents/${documentId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);

    expect(documentRes.body.data.document).toMatchObject({
      id: documentId,
      title: "更新后的标题",
    });
  });

  it("saves multilingual content above the ordinary JSON limit and enforces the document contract", async () => {
    const { accessToken } = await registerAndLogin();
    const auth = { Authorization: "Bearer " + accessToken };
    const created = await request(server).post("/api/v1/projects").set(auth).send({ title: "长文档" }).expect(201);
    const url = "/api/v1/documents/" + String(created.body.data.document.id);
    const content = "中".repeat(400_000) + "a".repeat(DOCUMENT_CONTENT_LIMIT - 400_000);
    const saved = await request(server).patch(url).set(auth).send({ content }).expect(200);
    expect(saved.body.data.document.content === content).toBe(true);
    await request(server)
      .patch(url)
      .set(auth)
      .send({ content: content + "字" })
      .expect(400);
    await request(server).patch(url).set(auth).type("json").send('{"title":').expect(400);
    await request(server).patch(url).type("json").send('{"title":').expect(401);
  });

  it("serializes concurrent edits from the project and document endpoints", async () => {
    const { accessToken } = await registerAndLogin();
    const auth = { Authorization: "Bearer " + accessToken };
    const created = await request(server).post("/api/v1/projects").set(auth).send({ title: "start" }).expect(201);
    const projectId = created.body.data.project.id as string;
    const documentId = created.body.data.document.id as string;
    for (let round = 0; round < 10; round++) {
      const titles = ["project-" + round, "document-" + round];
      const content = "body-" + round;
      // 交替验证改标题和只存正文，后者不能回写排队前的旧标题。
      const body = round % 2 === 0 ? { title: titles[1], content } : { content };
      await Promise.all([
        request(server)
          .patch("/api/v1/documents/" + documentId)
          .set(auth)
          .send(body)
          .expect(200),
        request(server)
          .patch("/api/v1/projects/" + projectId)
          .set(auth)
          .send({ title: titles[0] })
          .expect(200),
      ]);
      const { Project, Document } = runtime.database.models;
      const project = await Project.findByPk(projectId);
      const document = await Document.findByPk(documentId);
      expect(round % 2 === 0 ? titles : [titles[0]]).toContain(project?.title);
      expect(document?.title).toBe(project?.title);
      expect(document?.content).toBe(content);
    }
  });

  it("prevents users from updating another user's project", async () => {
    const firstUser = await registerAndLogin();
    const secondUser = await registerAndLogin();

    const createRes = await request(server)
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${firstUser.accessToken}`)
      .send({ title: "不可更新项目" })
      .expect(201);

    const projectId = createRes.body.data.project.id as string;

    await request(server)
      .patch(`/api/v1/projects/${projectId}`)
      .set("Authorization", `Bearer ${secondUser.accessToken}`)
      .send({ title: "越权标题" })
      .expect(404);
  });

  it("paginates the project list and reports total/hasMore", async () => {
    const { accessToken } = await registerAndLogin();
    const auth = { Authorization: `Bearer ${accessToken}` };

    const createdIds: string[] = [];
    for (const title of ["p1", "p2", "p3"]) {
      const res = await request(server).post("/api/v1/projects").set(auth).send({ title }).expect(201);
      createdIds.push(res.body.data.project.id as string);
    }

    const { Project } = runtime.database.models;
    const sameTime = new Date("2026-01-02T03:04:05Z");
    // Model.update 会跳过只包含 updatedAt 的更新，直接给本用例的三条记录写入同一时间。
    const where = { id: createdIds };
    await runtime.database.sequelize.getQueryInterface().bulkUpdate("Projects", { updatedAt: sameTime }, where);
    const rows = await Project.findAll({ where, attributes: ["id", "updatedAt"] });
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.updatedAt.getTime() === sameTime.getTime())).toBe(true);
    const firstPage = await request(server).get("/api/v1/projects?limit=2&offset=0").set(auth).expect(200);
    expect(firstPage.body.data.projects).toHaveLength(2);
    expect(firstPage.body.data.pagination).toEqual({ total: 3, limit: 2, offset: 0, hasMore: true });

    const lastPage = await request(server).get("/api/v1/projects?limit=2&offset=2").set(auth).expect(200);
    expect(lastPage.body.data.projects).toHaveLength(1);
    expect(lastPage.body.data.pagination).toEqual({ total: 3, limit: 2, offset: 2, hasMore: false });

    // 两页之间不应重复返回同一个项目。
    const ids = [...firstPage.body.data.projects, ...lastPage.body.data.projects].map(
      (project: { id: string }) => project.id,
    );
    expect(new Set(ids).size).toBe(3);
    expect(ids).toEqual(
      rows
        .map((row) => row.id)
        .sort()
        .reverse(),
    );
  });

  it("applies a default page size and rejects an oversized limit", async () => {
    const { accessToken } = await registerAndLogin();
    const auth = { Authorization: `Bearer ${accessToken}` };

    const defaulted = await request(server).get("/api/v1/projects").set(auth).expect(200);
    expect(defaulted.body.data.pagination).toMatchObject({ limit: 20, offset: 0 });

    // 上限存在的意义就是不允许客户端把分页退化成全表扫描。
    await request(server).get("/api/v1/projects?limit=1000").set(auth).expect(400);
    await request(server).get("/api/v1/projects?offset=-1").set(auth).expect(400);
  });

  it("deletes authenticated user projects and their documents", async () => {
    const { accessToken } = await registerAndLogin();

    const createRes = await request(server)
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${accessToken}`)
      .send({ title: "待删除项目" })
      .expect(201);

    const projectId = createRes.body.data.project.id as string;
    const documentId = createRes.body.data.document.id as string;

    const deleteRes = await request(server)
      .delete(`/api/v1/projects/${projectId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);

    expect(deleteRes.body).toEqual({
      code: 200,
      message: "删除项目成功",
      data: null,
    });

    const listRes = await request(server)
      .get("/api/v1/projects")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    expect(listRes.body.data.projects).toEqual([]);

    await request(server)
      .get(`/api/v1/documents/${documentId}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(404);
  });

  it("prevents users from deleting another user's project", async () => {
    const firstUser = await registerAndLogin();
    const secondUser = await registerAndLogin();

    const createRes = await request(server)
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${firstUser.accessToken}`)
      .send({ title: "不可删除项目" })
      .expect(201);

    const projectId = createRes.body.data.project.id as string;

    await request(server)
      .delete(`/api/v1/projects/${projectId}`)
      .set("Authorization", `Bearer ${secondUser.accessToken}`)
      .expect(404);
  });

  it("prevents users from reading another user's project", async () => {
    const firstUser = await registerAndLogin();
    const secondUser = await registerAndLogin();

    const createRes = await request(server)
      .post("/api/v1/projects")
      .set("Authorization", `Bearer ${firstUser.accessToken}`)
      .send({ title: "私有项目" })
      .expect(201);

    const projectId = createRes.body.data.project.id as string;

    await request(server)
      .get(`/api/v1/projects/${projectId}`)
      .set("Authorization", `Bearer ${secondUser.accessToken}`)
      .expect(404);
  });
});
