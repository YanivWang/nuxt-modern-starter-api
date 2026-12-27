# 快速上手

本页帮助新人把项目跑起来，并理解每个常用命令背后的作用。

## 前置环境

项目运行依赖：

- Node.js `>=20.19.5`
- pnpm `>=10.17.0`
- MySQL 8.x
- Redis 7.x，用于 JWT 黑名单、分布式限流计数与登录失败锁定

如果只是阅读代码或构建文档，只需要 Node.js 与 pnpm。运行 API 集成测试、本地 API 或 Docker 环境时，需要 MySQL 与 Redis。

## 安装依赖

```bash
pnpm install
```

项目使用 pnpm lockfile 固定依赖版本。`package.json` 中的 `packageManager` 明确要求 `pnpm@10.17.0`，CI 也使用同一主版本。

## 生成独立后端

在已安装依赖的仓库里执行 `pnpm create:starter ../accounts-api`。请指定仓库外尚不存在的目录，创建完成后进入新目录，按其 README 独立安装、配置和启动。

生成器默认仅带账号、会话与基础资料。假设需要带管理员写入的新闻和图片上传，可以执行下面的命令。

```bash
pnpm create:starter ../publisher-api --features news-write,images --port-base 21000
```

`news` 提供匿名读取，`news-write` 还会带入 `roles`。`nuxt` 增加新闻变更通知。`images` 与 `chunks` 分别控制图片和分片上传。`profile` 增加职业与简介字段，`optional-auth` 提供匿名识别中间件。生成项目只连接为它新建的空库。

下文介绍仓库根目录的完整示例，已有部署继续使用此入口和原迁移历史。

## 本机启动 API

```bash
cp .env.example .env.development
# 按本机 MySQL/Redis 修改 .env.development 中 DB_*、REDIS_URL、REDIS_PASSWORD 等配置
pnpm dev
```

`pnpm dev` 实际执行：

```bash
cross-env NODE_ENV=development nodemon --exec tsx src/server.ts
```

这表示开发环境直接运行 TypeScript 源码，入口是 `src/server.ts`。它不会自动启动 MySQL 或 Redis，所以你需要先准备依赖服务。

## Docker 开发环境

如果你希望 MySQL、Redis、API 和 Nginx 网关一起启动：

```bash
cp .env.example .env.development
pnpm docker:dev
```

开发 Compose 会启动：

- MySQL：宿主机 `3306`
- Redis：宿主机 `6379`
- REST API：只监听容器内 `3000`，**不发布到宿主机**
- Nginx 网关：宿主机 `2027`
- Node 调试端口：宿主机 `9229`

所以 Docker 开发环境下所有 HTTP 访问都走网关：

- API：`http://localhost:2027`
- Swagger：`http://localhost:2027/api-docs`
- OpenAPI YAML：`http://localhost:2027/openapi.yaml`

`http://localhost:3000` 只在本机直接 `pnpm dev` 时可用；此时 Swagger 是 `http://localhost:3000/api-docs`，OpenAPI 是 `http://localhost:3000/openapi.yaml`。

注意本机 `pnpm dev` 默认也用 `3000`，会和 Nuxt 前端的开发端口冲突。前后端一起跑时，建议后端走 Docker 网关（`2027`），把 `3000` 留给前端。

## 与 Nuxt 前端联调

若同时开发 `nuxt-modern-starter` 前端，请保持以下配置一致：

| 配置项                      | 推荐值                         |
| --------------------------- | ------------------------------ |
| 前端 `NUXT_PUBLIC_API_BASE` | `http://localhost:2027/api/v1` |
| 后端 `CORS_ORIGINS`         | 包含 `http://localhost:3000`   |
| 前端开发地址                | `http://localhost:3000`        |
| API Docker 网关             | `http://localhost:2027`        |

修改 `.env.development` 后需要重建 API 容器，而不是仅 `restart`：

```bash
docker compose --env-file .env.development \
  -f docker/docker-compose.base.yaml \
  -f docker/docker-compose.dev.yaml \
  up -d --force-recreate api
```

联调验证路径：

- 公开站：新闻列表/详情、定价页（`/api/v1/content/*`）
- 登录 → `/app/workspace` 列表/创建/删除 → `/app/workspace/:projectId/edit` 保存文档 → `/app/workspace/:projectId/preview` HTML 预览

## 文档站命令

本 VitePress 文档站位于 `docs-site/`。

```bash
pnpm docs:dev
pnpm docs:build
pnpm docs:preview
```

用途：

- `docs:dev`：本地开发文档，支持热更新。
- `docs:build`：构建静态文档站，输出到 `docs-site/.vitepress/dist`。
- `docs:preview`：预览已构建的文档站。

## 常用质量命令

```bash
pnpm architecture:check
pnpm env:check
pnpm typecheck
pnpm lint
pnpm format:check
pnpm openapi:check
pnpm contract:check-consumer
pnpm test
pnpm build
pnpm check
```

`pnpm check` 是完整质量门禁，会依次运行架构边界检查、生产环境变量落位检查、类型检查、lint、格式检查、OpenAPI 同步检查、消费者契约检查、测试和构建。

`env:check` 比对 `.env.production.example` 与生产 Compose 的 `api.environment`：两份清单都是手工维护的，
漏一个不会报错，表现是「运维照文档改了配置但毫无效果」。CI 中执行的是等价的 `pnpm run check`。

测试文件不放在 `src/` 下：`tests/unit/` 承载不依赖外部服务的单元测试，`tests/integration/` 承载依赖 MySQL/Redis 的 API 集成测试。

## 数据库迁移命令

```bash
pnpm db:migrate
pnpm db:migrate:pending
pnpm db:migrate:executed
pnpm db:migrate:undo
pnpm db:drop-create
pnpm db:grant-admin <username>
```

开发和测试环境启动时会自动执行 pending migrations。生产 Compose 由独立的 `migrate` 服务完成迁移。自行部署时，确认目标数据库已就绪且可达后，在启动 API 之前执行以下命令。

```bash
pnpm build
pnpm db:migrate:prod
```

`db:drop-create` 会删除当前库表再重建，只能用于开发或测试。

`db:grant-admin` 授予公开内容写接口所需的 `admin` 角色。新库里没有任何管理员，
`POST/PATCH/DELETE /api/v1/content/news` 对所有人关闭，直到显式授予。
