# 整体架构

项目采用模块化单体，并用显式依赖组装保证业务模块、HTTP 层和基础设施实现之间的单向依赖。

## 装配入口

仓库根目录运行兼容现有调用方的完整示例。创建新项目时，`starter/create.mjs` 按 `starter/features.mjs` 的依赖关系选择源码、迁移、依赖和测试，在输出目录生成独立契约。下文的装配图描述完整示例。创建参数见[快速上手](./getting-started)。

## 依赖方向

```text
server.ts
  -> runtime.ts（唯一组合根）
    -> infrastructure adapters
    -> modules/<domain>/index.ts
      -> routes/controller
        -> application service
          -> contract / port / database dependency

app.ts
  <- 已组装的 Router、探针、解析前路由、可选静态目录与错误处理器
```

规则：

- `src/runtime.ts` 是唯一选择具体 Adapter 的地方。
- `src/app.ts` 是纯 Express 工厂，不创建数据库、Redis 或业务 Service。
- 模块通过 `index.ts` 暴露模块工厂，通过 `ports/`、`*.contract.ts` 暴露稳定契约。
- 模块不能导入 `src/infrastructure/`，Service 不能导入 Express middleware。
- 跨模块依赖只能指向目标模块的 `index.ts`、`*.contract.ts`、`ports/`，或以 `import type` 引用 `*.model.ts`（模型外键类型引用在编译后擦除，不建立运行时依赖；值导入仍被拒绝）。
- `pnpm architecture:check`（`scripts/validate-architecture.mjs`）在 CI 中强制校验这些边界，违反会直接阻断构建。

## 目录职责

```text
src/
  server.ts                   进程监听、信号处理、优雅退出
  runtime.ts                  创建依赖、组装模块、连接和释放基础设施
  app.ts                      Express 中间件和 Router 装配
  migrate.ts                  命令行数据库迁移入口
  env.ts                      环境配置和启动期校验
  openapi.ts                  从 Zod schema 与响应契约生成 OpenAPI 3.1 文档
  swagger.ts                  挂载 /api-docs 与 /openapi.yaml
  db/                         Sequelize、模型注册、迁移基线、分页快照与 Umzug 迁移
  redis.ts                    可选 Redis 连接生命周期
  infrastructure/
    auth/                     Redis TokenBlacklist 与 LoginAttemptTracker Adapter
    content/                  MySQL Sequelize ContentRepository Adapter
    maintenance/              后台定时清理调度器（过期会话与废弃分片）
    observability/            Prometheus RED 指标与 /metrics 路由
    rate-limit/               Redis 共享限流 Store
    revalidation/             Nuxt ContentRevalidator Adapter
    storage/                  本地 FileStorage/LargeUploadStorage Adapter
  modules/
    auth/ user/ content/ workspace/ document/ upload/
  middlewares/                Express 横切能力
  shared/
    errors/                   与 HTTP 解耦的 AppError
    http/                     响应信封与分页约定
  routes/                     健康和就绪探针工厂
  types/                      Express 与 JWT 类型声明扩展
  utils/                      无业务归属的纯工具
```

## 启动与关闭

`server.ts` 调用 `createRuntime()`，随后执行：

1. `database.connect()`：连接 MySQL；开发和测试环境追 pending migrations。
2. `redisConnection.connect()`：配置 `REDIS_URL` 时连接 Redis。
3. `localFileStorage.ensureRoot()`：确保当前 Adapter 的存储根目录存在。
4. `runtime.app.listen()`：依赖就绪后才接收流量。

关闭时先停止 HTTP server，再通过 `runtime.disconnect()` 并行释放数据库和 Redis。10 秒超时负责容器停止兜底。

## Express 装配

`createApp(dependencies)` 的顺序是：

```text
helmet / cors
  -> requestId / metricsMiddleware / request log
  -> /uploads（staticRateLimit + express.static）
  -> /health / /ready / /metrics
  -> globalRateLimit / compression / urlencoded
  -> beforeJson 路由（document.routes，认证后独立解析大正文 JSON）
  -> express.json
  -> Swagger（/openapi.yaml、/api-docs）
  -> /api/v1 业务 Routers
  -> notFound AppError
  -> errorHandlers（uploadError） / errorMiddleware
```

App 不知道 Router 内部的 Service，也不知道 FileStorage 是本地磁盘还是对象存储。

## 模块结构

典型模块：

```text
modules/<domain>/
  index.ts                    模块公开入口和模块工厂
  <domain>.routes.ts          HTTP 路由工厂
  <domain>.controller.ts      HTTP 参数和响应适配
  <domain>.service.ts         应用用例、事务和业务规则
  <domain>.schema.ts          Zod 请求契约
  <domain>.contract.ts        可跨模块使用的 DTO/类型（需要时）
  <domain>.model.ts           Sequelize 模型（需要时）
  ports/                      模块需要的可替换外部能力
```

`routes/controller/service` 都由工厂接收依赖，不再通过 import 获取业务全局单例。Controller 只处理 HTTP；Service 不接收 `Request`、`Response`，也不创建 HTTP 状态码错误。

## 组合根装配与 Port / Adapter

`src/runtime.ts` 是唯一选择具体 Adapter 的位置。当前装配：

| 依赖 / Port           | 当前 Adapter                    | 用途 / 替换场景                         |
| --------------------- | ------------------------------- | --------------------------------------- |
| `TokenBlacklist`      | `redis-token-blacklist`         | 登出后使 access token 立即失效          |
| `LoginAttemptTracker` | `redis-login-attempt-tracker`   | 账号级登录失败锁定                      |
| 限流计数存储          | `redis-rate-limit.store`        | 多实例共享限流阈值                      |
| `ContentRepository`   | `sequelize-content.repository`  | MySQL 新闻查询与持久化；可换 CMS        |
| `ContentRevalidator`  | `nuxt-content-revalidator`      | 内容变更后刷新前端缓存；可换消息队列    |
| `FileStorage`         | `local-file-storage`            | 本地磁盘图片上传；可换 OSS / S3 / MinIO |
| `LargeUploadStorage`  | `local-large-upload`            | 本地分片和 `.data` 会话；可换对象存储   |
| 指标                  | `observability/metrics`         | Prometheus RED 指标与 `/metrics`        |
| 清理调度              | `maintenance/cleanup.scheduler` | 定期清理会话行、临时分片与过期完成标记  |

替换实现（例如把本地磁盘换成 S3）只需要新增实现同一 Port 的 Adapter，并在 `src/runtime.ts` 改一行注入；业务模块和 HTTP 契约保持不变。

数据库没有为了形式统一而给每张表增加 Repository。当前 CRUD 模块由组合根注入 `AppDatabase`，继续使用 Sequelize Model；只有数据源真正需要替换或领域查询复杂度明显上升时，才新增领域 Repository Port。

## 错误边界

业务和应用层使用 `AppError` 分类：

```text
BAD_REQUEST / UNAUTHORIZED / FORBIDDEN / NOT_FOUND
CONFLICT / GONE / TOO_MANY_REQUESTS / INTERNAL
```

`errorMiddleware` 是唯一把错误分类映射为 HTTP 状态码的地方。未知异常和 `INTERNAL` 不向客户端暴露内部信息；日志保留 requestId、路由模板、错误分类和有限栈帧。

## 事务边界

- Workspace、Project、Document 的初始化在同一 Sequelize transaction 内，默认 Workspace 也显式接收该 transaction。
- 项目标题与 Document 标题同步在同一 transaction 内。
- refresh token 轮换使用 transaction 和行锁，查询旧会话、创建新会话、撤销旧会话保持原子性。
- Service 负责完整用例事务，Controller 和 Adapter 不拆分业务事务。

## 数据模型

```text
User
├── UserProfile
├── UserRefreshToken
└── Workspace
    └── Project
        └── Document

NewsArticle（独立表，承载公开新闻内容，不归属于单个用户）
```

当前是个人 Workspace 产品边界。没有真实组织协作业务前，不空建 Organization、Member、RBAC、Audit、Billing、CQRS 或 Outbox。团队业务落地后，应先引入 WorkspaceMember 和明确角色，再把资源授权统一收敛到 Workspace 边界。

## 测试结构

```text
tests/unit/          不依赖 MySQL/Redis
tests/integration/   通过 createTestRuntime 使用真实 HTTP、MySQL、Redis
```

集成测试在清理表之前强制要求 `APP_ENV=test` 且 `DB_NAME` 明确包含 `test`，防止外部环境变量误把测试指向非测试库。

## 适用范围

当前架构适合单体 Web API、中小型 SaaS、个人 Workspace、内容接口和单实例本地上传。多实例部署前需要把本地文件和分片会话替换为共享 Adapter；复杂团队协作出现后再扩充领域模型，不通过微服务或通用 BaseRepository 提前制造复杂度。
