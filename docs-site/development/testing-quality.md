# 开发、测试与质量门禁

项目把类型、格式、lint、接口文档、测试和构建串成一个完整质量门禁。

## 常用脚本

```bash
pnpm dev
pnpm dev:debug
pnpm architecture:check
pnpm env:check
pnpm typecheck
pnpm lint
pnpm format
pnpm format:check
pnpm openapi:generate
pnpm openapi:check
pnpm test
pnpm build
pnpm check
```

最重要的是：

```bash
pnpm check
```

它与 CI 执行的 `pnpm run check` 等价。

## check 做了什么

`package.json` 中：

```text
architecture:check
  -> env:check
  -> typecheck
  -> lint
  -> format:check
  -> openapi:check
  -> contract:check-consumer
  -> test
  -> build
```

这保证：

- 模块、HTTP 层与 infrastructure 之间的导入边界没有被破坏。
- `.env.production.example` 里的每个应用变量都真的传进了生产 api 容器。
- TypeScript 类型正确。
- ESLint 规则通过。
- Prettier 格式一致。
- OpenAPI 生成物与源码同步。
- 配置 `API_CONSUMER_ROOT` 时校验消费者副本，缺失或漂移均失败。未配置时不访问相邻目录。
- 单元测试和集成测试通过。
- 生产 TypeScript 构建成功。

## 架构边界检查

命令：

```bash
pnpm run architecture:check
```

执行 `scripts/validate-architecture.mjs`，它扫描 `src/**/*.ts` 的相对导入，命中以下任意一条就报错退出：

- `src/modules/` 下的文件导入 `src/infrastructure/`（具体 Adapter 只能由 `src/runtime.ts` 选择）。
- 跨模块导入的目标不是对方的 `index.ts`、`*.contract.ts`、`ports/`，或非 `import type` 方式的 `*.model.ts`（模型外键类型引用仅允许 `import type`）。
- `*.service.ts` 导入 `src/middlewares/`（应用服务不依赖 HTTP 中间件）。

它是纯静态检查，不需要 MySQL 或 Redis，因此排在 `check` 的第一步。

## 类型检查

命令：

```bash
pnpm run typecheck
```

执行：

```bash
tsc --noEmit -p tsconfig.json
```

`tsconfig.json` 包含：

- `src/**/*.ts`
- `src/types/**/*.d.ts`
- `scripts/**/*.ts`
- `tests/**/*.ts`

这样运行时代码、脚本和测试都会被类型检查覆盖。生产构建使用 `tsconfig.build.json`，只编译 `src/**/*.ts` 到 `dist/`。

## lint

命令：

```bash
pnpm run lint
```

ESLint 配置：

```text
eslint.config.js
```

关键规则：

- TypeScript 类型感知推荐规则。
- 强制 consistent type imports。
- 禁止 floating promises。
- 禁止误用 promises。
- 关闭 require-await。
- 对脚本和测试放宽少量 unsafe 规则。
- 测试例外规则只匹配 `tests/**/*.ts`，运行时代码不再混放 `.test.ts`。

忽略目录：

- `dist`
- `coverage`
- `logs`
- `uploads`
- `.data`
- `.pnpm-store`
- `node_modules`
- `docs-site/.vitepress/dist`

这些都是构建、测试、依赖缓存或运行时产物。

## 格式化

命令：

```bash
pnpm run format
pnpm run format:check
```

项目使用 Prettier 统一格式。

注意：`format` 会写文件；`format:check` 只检查。

## 测试结构

项目测试分三部分：

```text
test:coverage（单独跑单测可用 test:unit）
  不依赖外部服务的单元测试与覆盖率阈值门禁

test:integration
  依赖 MySQL 和 Redis 的 API 集成测试

test:env
  单独验证环境变量导入与校验
```

测试文件按目录边界摆放：

- `tests/unit/`：不依赖外部服务的单元测试。
- `tests/integration/`：依赖 MySQL/Redis 的 API 集成测试。
- `src/`：只保留运行时代码，不放测试文件。

总命令：

```bash
pnpm test
```

## 单元测试

命令：

```bash
pnpm test:unit
```

执行：

```bash
cross-env APP_ENV=test NODE_ENV=test vitest run
```

当前覆盖（`tests/unit/` 共 27 个测试文件）：

- 路由装配与契约：`assembly.test.ts`、`openapi.test.ts`、`consumer-contract.test.ts`、`integration-harness.test.ts`
- 部署、环境与迁移：`deployment.test.ts`、`env.redis.test.ts`、`migrator.test.ts`
- 中间件与工具：`rate-limit.test.ts`、`request-id.test.ts`、`require-role.test.ts`、`http-helpers.test.ts`、`logger.test.ts`
- 基础设施 Adapter：`cleanup.test.ts`、`large-upload.adapter.test.ts`、`large-upload.internals.test.ts`、`login-attempt-tracker.test.ts`、`redis-command.test.ts`、`revalidation.test.ts`、`sequelize-content.repository.test.ts`
- 业务模块：`auth-cookie.test.ts`、`auth-session.service.test.ts`、`auth.service.test.ts`、`content.service.test.ts`、`document.service.test.ts`、`jwt-verify.service.test.ts`、`user.service.test.ts`、`workspace.service.test.ts`

## 集成测试

命令：

```bash
pnpm test:integration
```

执行：

```bash
cross-env APP_ENV=test NODE_ENV=test vitest run --config vitest.integration.config.ts
```

集成测试依赖：

- MySQL
- Redis
- `.env.test`

`tests/integration/support/test-runtime.ts` 会在连接和清表前强制校验 `APP_ENV=test`，并要求 `DB_NAME` 明确包含 `test`；不满足时直接拒绝运行。

集成测试清理 Redis 前会检查 `REDIS_URL` 指向专用的非零逻辑库，CI 使用 `/1`。清理使用当前应用和测试库的键前缀，保留其他工程的键。测试运行时默认关闭外部缓存刷新，回调用例显式提供测试地址和模拟的 `fetch`。上传相关的测试使用独立临时目录，测试结束时只清理本次创建的目录。

当前 `tests/integration/auth.integration.test.ts` 覆盖：

- 注册用户、密码下限兼容存量短密码、重复用户名返回 409。
- 登录返回 `accessToken`、`refreshToken` 及对应 TTL 字段（**无** `token` 别名）。
- Bearer 与 httpOnly Cookie 访问 `/api/v1/me`，以及 `/api/v1/me/profile` 头像 500 字符上限与非法日期校验。
- Cookie 写操作要求 CSRF、refresh token 轮换、重放检测整链撤销。
- 已过期但签名有效的 access token 允许登出，登出后黑名单生效并撤销 refresh token。
- 无版本 `/api` 别名返回 404，Redis 断连后公开路由保持可用且认证安全降级。

当前 `tests/integration/product-foundation.integration.test.ts` 覆盖：

- 标准 `{ code, message, data }` 响应 envelope。
- 登录用户创建项目，并在同一事务中初始化关联 Document。
- 分页列出、读取、更新项目标题（同步更新文档标题）以及读取/保存大正文文档与并发编辑序列化。
- 删除自己的项目，并验证关联 Document 被级联清理。
- 跨用户无法读取、更新或删除他人的项目或文档。

当前 `tests/integration/content.integration.test.ts` 覆盖：

- 无需登录即可按 `Accept-Language` / `locale` 分页获取本地化新闻列表与详情（含排序稳定性与 `limit` 上限校验）。
- 未知新闻 slug 返回 404。
- 无需登录即可获取本地化定价页内容。
- 管理员登录后可创建/更新/删除新闻，并触发 Nuxt revalidate（`paths` 含中英文新闻列表与详情）。
- 未登录返回 401、普通登录账号返回 403。

当前 `tests/integration/response-contract.integration.test.ts` 覆盖：

- 用 OpenAPI 同一份 Zod 响应 schema 校验真实 HTTP 响应体，覆盖认证、`/api/v1/me` 与 `/api/v1/me/profile`（空与已填写）、项目/文档 CRUD、公开内容读写、普通图片与头像上传、大文件分片上传全流程（`init` / `chunk` / `status` / `merge` / 秒传 / 幂等 `abort`）。

当前 `tests/integration/error-contract.integration.test.ts` 覆盖：

- 逐条触发契约声明的每个端点错误状态码（400/401/403/404/409/410/413），校验均返回标准 `ErrorBody`，并反向断言所有声明过的端点特有状态码都能被实际触发。

### 当前未覆盖（集成测试 gap）

- Cookie 认证下 PATCH 文档/项目的 CSRF 集成断言（登录态 CSRF 校验已在 `auth.integration.test.ts` 覆盖）
- 限流 429 真实 HTTP 窗口集成断言（限流策略由 `tests/unit/middlewares/rate-limit.test.ts` 单测覆盖）
- `optionalAuthMiddleware`（未在完整示例路由挂载，由 `starter/verify.mjs` 在选装场景验证）

## 环境变量测试

命令：

```bash
pnpm test:env
```

只做一件事：

```ts
import "../src/env.js";
```

如果配置不合法，导入阶段就会失败。

## OpenAPI 检查

生成：

```bash
pnpm openapi:generate
pnpm format
```

`openapi:generate` 直接输出 js-yaml 的原始格式，与 Prettier 的 YAML 风格不同，因此生成后需要再跑一次 `pnpm format`，否则 `format:check` 会失败。

检查：

```bash
pnpm openapi:check
```

`openapi:check` 比较的是解析后的 spec，不比较 YAML 文本格式。如果接口或 schema 变化后忘记更新 `docs/openapi.yaml`，CI 会失败。

## 构建

命令：

```bash
pnpm run build
```

执行：

```bash
tsc -p tsconfig.build.json
```

输出：

```text
dist/
```

生产运行：

```bash
node dist/server.js
```

## CI

配置：

```text
.github/workflows/ci.yml        # 主仓库完整质量门禁
.github/workflows/starters.yml  # 11 种独立后端生成组合矩阵验证
```

触发：

- push 到 main
- pull request 到 main

CI services：

- MySQL 8.4
- Redis 7 alpine

主门禁流程（`ci.yml`）：

1. Checkout。
2. Setup pnpm。
3. Setup Node.js 22。
4. 安装依赖。
5. 运行 `pnpm run check`（架构边界 → 生产环境变量落位 → 类型 → lint → 格式 → OpenAPI 同步 → 消费者契约 → 测试 → 构建）。

`starters.yml` 额外运行 `node --test starter/*.test.mjs`，对 11 种功能组合在离线元缓存环境下生成独立后端，并在隔离服务下依次运行 `pnpm run check`、`starter/verify.mjs` 与基础版 `starter/negative.mjs`。

## 新人开发建议

提交前建议运行：

```bash
pnpm run check
```

如果只改文档：

```bash
pnpm docs:build
pnpm run format:check
```

如果只改 OpenAPI：

```bash
pnpm openapi:generate
pnpm format
pnpm openapi:check
```

如果只改认证/用户接口：

```bash
pnpm test:integration
```

如果只改工具函数：

```bash
pnpm test:unit
```

## 排查失败思路

### typecheck 失败

先看 TypeScript 报错文件。常见原因：

- import 类型没有使用 `import type`。
- `req.validated` 类型断言不完整。
- Sequelize 模型字段与 `InferAttributes` / `*.contract.ts` DTO 声明不匹配。

### lint 失败

常见原因：

- Promise 没有 await 或 void。
- 类型导入没有单独写成 type import。
- 测试之外使用 unsafe assignment。

### format:check 失败

运行：

```bash
pnpm format
```

### openapi:check 失败

运行：

```bash
pnpm openapi:generate
```

然后确认 `docs/openapi.yaml` 的变化符合接口修改。

### integration test 失败

优先确认：

- MySQL 是否启动。
- Redis 是否启动。
- `.env.test` 中连接信息是否匹配本地服务。
- 测试数据库是否能创建表。

## 覆盖率门禁

单元测试带覆盖率阈值，配置在 `vitest.config.ts`，通过 `pnpm test:coverage` 执行，并已接入 `pnpm run check`。

统计范围只包含单元测试真正应当覆盖的纯逻辑（`shared/`、`utils/`、各模块 `*.service.ts`、Cookie 解析、上传纯逻辑、revalidator）。路由装配、模型定义和组合根由集成测试保证，把它们计入分母只会让阈值失去指导意义。`src/utils/logger.ts` 被显式排除——它是 winston transport 装配，在 import 期执行，对它做覆盖率要求只会催生无意义的测试。

阈值的定位是**防回退**，不是追求数字。约定是只升不降：补完测试后如果实测值明显高出当前阈值，请顺手把阈值上调。

## 测试环境的 bcrypt 代价

`.env.test` 把 `BCRYPT_ROUNDS` 设为允许范围内的最低值 10。哈希强度不是集成测试要验证的东西，而按生产代价（12）运行会让每次注册登录多花数百毫秒，把断言压到超时。

集成测试的 `testTimeout` 设为 30 秒：它们要走真实 MySQL、Redis 和 bcrypt，默认 5 秒不足以覆盖多次注册登录的用例。
