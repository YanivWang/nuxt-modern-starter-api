# 配置、数据库与 Redis

本页解释项目的启动配置、数据库连接、迁移策略和 Redis 设计。

## 环境变量加载规则

配置入口是 `src/env.ts`。

加载顺序：

```text
外部 process.env
  优先级最高，不会被文件覆盖

.env.{APP_ENV}
  例如 .env.development / .env.test / .env.production

.env.{APP_ENV}.local
  本机覆盖文件，适合放不提交的本地配置
```

`APP_ENV` 优先，其次 `NODE_ENV`，默认 `development`。

允许的环境：

- `development`
- `test`
- `production`

如果同时设置 `APP_ENV` 和 `NODE_ENV`，二者必须一致。这样可以避免“读取开发配置，但按生产模式运行”的隐患。

## 环境变量模板

项目提供：

- `.env.example`：开发环境模板。
- `.env.production.example`：生产环境模板。
- `.env.test`：测试环境默认值。

实际开发通常执行：

```bash
cp .env.example .env.development
```

生产部署通常执行：

```bash
cp .env.production.example .env.production
```

生产环境必须替换 `replace_with`、`change_me` 这类占位值，否则 `src/env.ts` 会拒绝启动。

## 核心配置分类

### 服务与日志

| 变量          | 说明                               |
| ------------- | ---------------------------------- |
| `APP_ENV`     | 应用环境，用于选择配置文件         |
| `NODE_ENV`    | Node/依赖库运行模式                |
| `PORT`        | API 监听端口，默认 3000            |
| `LOG_LEVEL`   | 日志级别，默认 info                |
| `LOG_TO_FILE` | 是否写入 logs 目录，生产默认 false |

注意 `LOG_LEVEL` 与 `LOG_TO_FILE` 不经过 `src/env.ts`，`src/utils/logger.ts` 直接读 `process.env`，因此它们没有 fail-fast 校验：值拼错时会静默退回默认行为（level 回退 `info`，`LOG_TO_FILE` 只认字符串 `"true"`）。

### CORS 与代理

| 变量                 | 说明                           |
| -------------------- | ------------------------------ |
| `CORS_ORIGINS`       | 逗号分隔的浏览器跨域来源白名单 |
| `TRUST_PROXY`        | Express trust proxy 配置       |
| `REQUEST_BODY_LIMIT` | JSON/urlencoded 请求体大小限制 |

### Nuxt 缓存失效（公开内容写操作）

| 变量                  | 说明                                                                 |
| --------------------- | -------------------------------------------------------------------- |
| `NEWS_PATHS`          | 逗号分隔的新闻列表页路径，默认 `/news,/en/news`                      |
| `NUXT_REVALIDATE_URL` | Nuxt revalidate 接口地址；未配置时新闻写操作静默跳过缓存失效         |
| `REVALIDATE_SECRET`   | 与前端约定的密钥，请求头 `x-revalidate-secret`；未配置时同样静默跳过 |

开发环境示例（与 `nuxt-modern-starter` 联调）：

```ini
CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173
NEWS_PATHS=/news,/en/news
NUXT_REVALIDATE_URL=http://localhost:3000/api/revalidate
REVALIDATE_SECRET=dev_revalidate_secret_replace_with_random_string
```

- `http://localhost:3000`：Nuxt 前端开发地址。
- `http://localhost:5173`：VitePress 文档站本地预览地址。
- `NUXT_REVALIDATE_URL` / `REVALIDATE_SECRET`：新闻创建/更新/删除后通知前端清 SWR 缓存；密钥需与前端一致。

修改 `.env.development` 后，Docker 开发环境需要 `--force-recreate api` 才会重新加载 CORS 与 revalidate 配置。

部署在 Nginx 或负载均衡后面时，通常需要 `TRUST_PROXY=1`，否则 `req.ip` 和限流客户端识别会退化为代理 IP。

### 限流

| 变量                          | 说明                            |
| ----------------------------- | ------------------------------- |
| `RATE_LIMIT_WINDOW_MS`        | 全局限流窗口                    |
| `RATE_LIMIT_MAX`              | 全局限流次数                    |
| `AUTH_RATE_LIMIT_WINDOW_MS`   | 认证接口限流窗口                |
| `AUTH_RATE_LIMIT_MAX`         | 认证接口限流次数                |
| `STATIC_RATE_LIMIT_WINDOW_MS` | `/uploads` 静态资源独立限流窗口 |
| `STATIC_RATE_LIMIT_MAX`       | `/uploads` 静态资源独立限流次数 |

生产默认全局限流更严格，开发环境默认更宽松。

### JWT、Cookie 与认证强度

| 变量                        | 说明                                      |
| --------------------------- | ----------------------------------------- |
| `JWT_SECRET`                | JWT 签名密钥，至少 32 字符                |
| `ACCESS_TOKEN_TTL_SECONDS`  | access token 有效期                       |
| `REFRESH_TOKEN_TTL_SECONDS` | refresh token 有效期                      |
| `AUTH_COOKIE_SECURE`        | Cookie 是否只在 HTTPS 下发送              |
| `BCRYPT_ROUNDS`             | bcrypt 代价因子，允许 10～15，默认 12     |
| `LOGIN_MAX_FAILED_ATTEMPTS` | 账号锁定前允许的连续登录失败次数，默认 10 |
| `LOGIN_LOCKOUT_SECONDS`     | 账号锁定时长（秒），默认 900              |

生产环境 `AUTH_COOKIE_SECURE` 默认 `true`。账号级登录失败锁定依赖 Redis；未配置 `REDIS_URL` 时自动降级为不锁定。

### 后台清理

| 变量                           | 说明                                      |
| ------------------------------ | ----------------------------------------- |
| `REFRESH_TOKEN_RETENTION_DAYS` | 过期/已撤销会话行的保留天数，默认 7       |
| `UPLOAD_TEMP_RETENTION_HOURS`  | 上传临时分片与完成标记保留小时数，默认 24 |
| `CLEANUP_INTERVAL_MS`          | 后台清理任务间隔（毫秒），默认 6 小时     |

### Redis

| 变量                           | 说明                                                            |
| ------------------------------ | --------------------------------------------------------------- |
| `AUTH_TOKEN_BLACKLIST_ENABLED` | 是否启用 JWT 黑名单                                             |
| `REDIS_NAMESPACE`              | 可选单段命名空间（`[a-zA-Z0-9_-]+`），用于多应用共享 Redis 隔离 |
| `REDIS_URL`                    | Redis 连接 URL                                                  |
| `REDIS_PASSWORD`               | Docker Redis 密码                                               |

如果关闭黑名单，`REDIS_URL` 可以为空。

`REDIS_PASSWORD`、下表的 `MYSQL_ROOT_PASSWORD`，以及 Compose / 构建 / 契约辅助变量（`GATEWAY_HOST_PORT`、`MYSQL_HOST_PORT`、`REDIS_HOST_PORT`、`DEBUG_HOST_PORT`、`NPM_REGISTRY`、`API_CONSUMER_ROOT`）均由 Docker Compose、镜像构建或脚本消费，应用进程本身不读取它们。

### MySQL

| 变量                  | 说明                   |
| --------------------- | ---------------------- |
| `DB_HOST`             | MySQL 主机             |
| `DB_PORT`             | MySQL 端口             |
| `DB_NAME`             | 数据库名               |
| `DB_USER`             | 应用数据库用户         |
| `DB_PWD`              | 应用数据库密码         |
| `MYSQL_ROOT_PASSWORD` | Docker MySQL root 密码 |

## 配置校验策略

`src/env.ts` 会在启动时 fail fast：

- 缺少必需变量直接退出。
- 端口必须在 `1~65535`。
- 正整数配置必须大于 0。
- 布尔值只接受明确格式，例如 `true/false/1/0/yes/no/on/off`。
- `JWT_SECRET` 长度至少 32 字符。
- `JWT_SECRET` 不能是常见弱默认值。
- 生产环境不能使用占位值。

这让配置错误尽早暴露，而不是服务启动后在请求中随机失败。

## Sequelize 连接

`src/db/index.ts` 创建 Sequelize 实例：

```text
new Sequelize(DB_NAME, DB_USER, DB_PWD, {
  host: DB_HOST,
  port: DB_PORT,
  dialect: "mysql"
})
```

各环境均关闭 Sequelize SQL 日志，避免 SQL 和参数中的业务内容写入日志。

数据库目录职责：

```text
src/db/
  index.ts
    创建 Sequelize 连接，调用 initModels，并统一导出 database 对象

  models.ts
    从各业务模块导入 define*Model()，按依赖顺序注册模型和关联

  baseline.ts
    登记完整服务的必需迁移清单，防止遗漏或混用其他库迁移

  migrator.ts
    配置 Umzug、迁移 glob、迁移记录存储和日志适配

  page-snapshot.ts
    在 REPEATABLE READ 只读事务中执行分页查询，保证总数与列表共享快照

  migrations/
    保存 createTable / addColumn / changeColumn / addIndex 等结构变更脚本
```

模型注册：

```text
initModels(sequelize)
  -> defineUserModel()
  -> defineUserProfileModel()
  -> defineUserRefreshTokenModel()
  -> defineWorkspaceModel()
  -> defineProjectModel()
  -> defineDocumentModel()
  -> defineNewsArticleModel()
```

`src/db/index.ts` 不导出零散的模型变量，只导出一个 `database` 对象：

- `database.sequelize`：连接实例，用于开事务
- `database.models`：`User`、`UserProfile`、`UserRefreshToken`、`Workspace`、`Project`、`Document`、`NewsArticle`
- `database.connect()` / `database.disconnect()`：生命周期

业务 Service 不 import 这个对象，而是由 `src/runtime.ts` 以 `AppDatabase` 类型注入。

## 迁移策略

迁移工具是 Umzug。

迁移文件：

```text
src/db/migrations/*.ts
```

迁移上下文是 Sequelize QueryInterface。

迁移文件直接使用 `createTable` / `addIndex`，不含 `tableExists` 等幂等守卫。开发阶段 schema 变更后，优先 `pnpm db:drop-create` 或重建数据库 volume，再执行迁移。

开发/测试环境：

- `database.connect()` 会自动运行 pending migrations。
- 这样本地和测试启动成本更低。

生产环境：

- `database.connect()` 只验证连接。
- 不自动改表。
- 生产 Compose 在新 API 启动前，用同一镜像运行一次 `migrate` 服务，迁移失败会阻止启动。
- 迁移记录统一用 `.js` 标识，兼容原先的 `.ts` 记录，回滚时同时处理两种名称。

自行部署时，确认生产库就绪且可达后执行以下命令。`db:migrate:prod` 同时设置 `APP_ENV` 和 `NODE_ENV` 为 `production`，外部注入的连接配置仍优先。

```bash
pnpm build
pnpm db:migrate:prod
```

## 当前表结构

### Users

保存账号、角色和基础展示字段。

关键约束：

- `username` 唯一。
- `password` 必填。
- `role` 默认 `user`（`user` / `admin`），用于公开内容写接口授权。
- `avatar` 可空，最长 500 字符（迁移 `20261226090000-widen-user-avatar` 扩宽）。

### UserProfiles

保存扩展资料（nickname、gender、birthday、bio 等）。

关键约束：

- `userId` 指向 `Users.id`。
- `userId` 唯一。
- **不含 `avatar` 列**；头像仅存 `Users.avatar`。
- 删除用户时级联删除资料。

### UserRefreshTokens

保存 refresh token 会话。

关键约束：

- `tokenHash` 唯一。
- `familyId` 标识同一次登录派生的 token 家族（带索引，用于重放检测与整链撤销）。
- `revokedAt` / `revokedReason` 记录撤销时间与原因（`rotated` / `logout` / `replay_detected` / `user_missing`）。
- `userId` 有索引。
- `expiresAt` 有索引。
- 删除用户时级联删除 token 会话。

### Workspaces

保存用户拥有的工作区。当前每个用户有一个 `type = personal` 的默认空间。

关键约束：

- `ownerId` 指向 `Users.id`。
- `(ownerId, type)` 唯一，保证同一用户每种类型只有一个工作区。
- 删除用户时级联删除工作区。

### Projects

保存项目元数据，关联到工作区与用户。

关键约束：

- `workspaceId` 指向 `Workspaces.id`。
- `ownerId` 指向 `Users.id`。
- 删除项目时级联删除关联 Document。

### Documents

保存编辑器文档内容，与项目一对一关联。

### NewsArticles

保存公开新闻双语原文，不归属于单个用户，与其余业务表无外键关联。

关键约束：

- `slug` 唯一（最长 120 字符）。
- `title`、`description`、`body` 以 JSON 列整体保存多语言内容。
- `publishedAt` 为最长 32 字符的不透明字符串，与 `createdAt` 建联合索引支撑列表分页排序。

## Redis 生命周期

`src/redis.ts` 根据是否配置了 `REDIS_URL` 创建客户端。

Redis 现在同时服务于三件事，因此它的启用条件是「有没有配地址」，而不是某一个功能开关：

| 用途           | 无 Redis 时的后果                                        |
| -------------- | -------------------------------------------------------- |
| JWT 黑名单     | 已签发 token 在自然过期前无法主动失效                    |
| 分布式限流计数 | 退化为单进程内存计数，多实例下实际阈值 = 配置值 × 实例数 |
| 登录失败锁定   | 账号级锁定失效，只剩基于 IP 的限流                       |

`AUTH_TOKEN_BLACKLIST_ENABLED=false` 只关闭黑名单，另外两项能力在 `REDIS_URL` 存在时仍然工作。

服务启动后，Redis 客户端在断线时自动重连。请求不进入离线队列，单条命令最多等待 1 秒。此限制只约束应用等待时间，已发出的写命令仍可能在 Redis 执行。

断连期间 `/ready` 返回 503，`/health` 仍返回 200。限流计数失败会记录错误并放行，公开内容仍可读取。依赖黑名单校验的请求不会绕过登录态检查。恢复连接后，限流器会重新加载缺失的脚本。

## JWT 黑名单

key 格式：

```text
${REDIS_PREFIX}jwt:blacklist:<jti>
```

其中 `REDIS_PREFIX` 由 `REDIS_NAMESPACE` 和 `APP_ENV` 推导：未配置 `REDIS_NAMESPACE` 的开发/生产环境为空字符串（保持存量兼容），配置后为 `app:<namespace>:<env>:`，测试环境固定为 `test:<namespace|local>:<hex(DB_NAME)>:`。

value：

```text
1
```

TTL：

```text
access token 剩余有效期
```

这样黑名单 key 会自动过期，不会永久增长。

## Redis 不做什么

当前 Redis 不负责：

- 通用业务缓存。
- session 存储。
- 分布式锁。
- 大文件上传状态。

如果未来要扩展这些能力，建议先抽象新的 service，不要直接把所有 Redis 操作塞进 `redis.ts`。

## /ready 就绪检查

`/ready` 会检查：

- MySQL：`sequelize.authenticate()`
- Redis：如果启用，则 `redis.ping()`

返回示例：

```json
{
  "status": "ready",
  "checks": {
    "mysql": "ok",
    "redis": "ok"
  }
}
```

如果没有配置 `REDIS_URL` 且关闭了黑名单，响应如下。

```json
{
  "status": "ready",
  "checks": {
    "mysql": "ok",
    "redis": "disabled"
  }
}
```

依赖不可用时返回 503。
