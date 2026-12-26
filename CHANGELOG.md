# 更新日志

本文件记录对使用方可见的变更。版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [未发布]

### 修复

- 生产 Compose 在 MySQL 就绪后执行独立迁移，成功后才启动 API。生产迁移命令显式选择生产配置，兼容已有的源码和编译迁移记录。
- 项目与文档改名使用一致的加锁顺序。项目和新闻列表增加唯一排序键，同一页的总数和记录共享读快照。
- 本地上传对同一用户的同一任务合并请求去重。测试使用独立上传目录、专用 Redis 逻辑库和显式缓存回调配置。
- Redis 断连时公开内容仍可访问，就绪探针返回 503，认证校验保持生效。
- 文档保存支持契约规定的正文长度，JSON 格式错误返回 400，请求体过大返回 413。新闻字段长度在写库前校验。错误日志排除请求原文、SQL 和绑定值。

### 安全

- **修复未认证的远程拒绝服务漏洞。** 畸形的 `access_token` Cookie（如 `access_token=%`）会让 Cookie 解析抛出 `URIError`；该异常发生在 `async` 认证中间件中，而 Express 4 不捕获中间件的 Promise reject，最终触发 Node 的未处理 rejection 并终止进程。现在解码失败按“无此 Cookie”处理，异步中间件统一经 `asyncMiddleware` 包装，并新增了进程级 `unhandledRejection` / `uncaughtException` 兜底。
- **新增 refresh token 重放检测。** 一次登录派生出的所有轮换 token 共享 `familyId`。当已撤销的 refresh token 再次被使用时，整个家族会被立即撤销（撤销在失败事务之外单独提交），使攻击者已换取的 token 同时失效。
- **新增账号级登录失败锁定。** 连续失败达到 `LOGIN_MAX_FAILED_ATTEMPTS` 后临时锁定该账号，弥补仅按 IP 限流无法防御分布式撞库的缺口。无 Redis 时该能力降级为不锁定。
- 限流计数改用 Redis 共享存储，修复多实例部署下实际阈值等于配置值乘以实例数的问题。
- 注册密码下限提高到 8 位，并显式拒绝超过 bcrypt 72 字节上限的密码；登录侧不套用该下限，避免把存量短密码用户挡在门外。
- bcrypt 代价因子改为可配（`BCRYPT_ROUNDS`），默认提高到 12。

### 新增

- `/metrics` 暴露 Prometheus 指标，含 RED 三类信号与 Node 默认进程指标。该端点不经 Nginx 网关暴露，仅供集群内抓取。
- 后台清理任务：定期删除过期/已撤销的 refresh token 会话行，以及客户端掉线遗留的大文件上传临时分片。
- 单元测试覆盖率阈值门禁，已接入 `pnpm run check`。

### 破坏性变更

- **业务接口只走 `/api/v1`，无版本别名 `/api` 已下线。** 曾短暂并行保留过别名，现已移除：
  同一实现挂两个前缀会让「哪条路径是契约」变得含糊，OpenAPI、集成测试与前端 adapter 都要各自维护两套说法。
  仍在打 `/api/*` 的调用方会拿到 404；`/metrics` 的 `api_version="legacy"` 计数可用来发现它们。
  破坏性变更今后只通过抬版本号（`/api/v2`）发布。
- **公开内容写接口（`POST`/`PATCH`/`DELETE /api/v1/content/news`）改为要求 admin 角色。**
  此前只校验「是否登录」，任何注册用户都能改删全站新闻。角色存 `Users.role`，由授权中间件每次请求现查库
  （不从 JWT 读，否则撤销管理员之后旧 token 仍然是管理员，直到自然过期）。新库默认没有任何管理员，
  需用 `pnpm db:grant-admin` 显式授予 —— 反过来做会在升级那一瞬间把全站写权限敞开。
- **`PUT /api/v1/uploads/large/:uploadId/chunks/:chunkIndex` 对未知 `uploadId` 返回 404。**
  此前该情形不返回任何响应，客户端只能一直等到超时。
- **大文件分片暂存目录从 `uploads/chunks-temp` 迁至 `.data/large-upload-chunks`。**
  `uploads/` 整个目录由 `express.static` 无鉴权发布，暂存目录落在其中意味着未合并的分片、
  以及含 `userId` 与原始文件名的 `meta.json` 都能被匿名下载。升级时正在进行中的上传任务需要重新发起；
  旧目录的存量由清理任务按保留期回收。
- **`ProjectDto` 移除了后端编造的前端路由字段。** 后端不应替前端决定 URL 形态。
- **公开新闻改由 MySQL 表 `NewsArticles` 承载，不再是进程内数组。**
  它有写接口、有管理员鉴权、有缓存失效回调，行为却是重启即丢、多实例各看各的：
  某个实例上创建的新闻，其他实例读不到，而 revalidate 通知的是别人不知道的变更。
  升级需要执行 `pnpm db:migrate`，迁移会建表并写入原先硬编码的四篇初始新闻。
  运行时创建的新闻从此跨重启保留 —— 依赖「重启回到初始数据」这一行为的演示脚本需要改。
  定价页仍是随构建发布的静态常量，它没有写接口。
  列表排序为 `publishedAt DESC, createdAt DESC`，与原先「新建的排在最前」一致。
- **`GET /api/v1/content/news` 改为分页返回。** 响应 `data` 中新增 `pagination`
  （`total` / `limit` / `offset` / `hasMore`），默认单页 20 条，上限 100。
  此前返回全量列表；新闻从硬编码四篇变成可增长的表之后，一个没有分页参数的列表端点
  就是「表能长多大，响应就能多大」。参数与 `GET /projects` 共用同一份分页约定。
  **前端需要同步适配** —— 尤其是按 slug 生成 sitemap 的消费方，必须翻页取全量，
  否则收录会被静默截断到第一页。

### 变更

- **`GET /api/v1/projects` 改为分页返回。** 响应 `data` 中新增 `pagination`（`total` / `limit` / `offset` / `hasMore`），默认单页 20 条，上限 100。此前返回全量列表，项目数增长后必然出问题。**前端需要同步适配。**
- Sequelize 模型改为 class-based `Model.init` 并接入 `InferAttributes`，消除了 39 处 `.get("field") as T` 强制类型转换，字段名与类型现在由编译器校验。
- 架构守卫规则收紧：跨模块引用模型只允许 `import type`，值导入仍被拒绝。
- 错误分派不再依赖错误文案与 `error.name` 字符串匹配，改用 `AppError` 类型判断。
- Redis 客户端的启用条件由 `AUTH_TOKEN_BLACKLIST_ENABLED` 改为“是否配置了 `REDIS_URL`”，因为它现在同时服务于黑名单、限流和登录失败计数。
- `/logout` 接受已过期但签名有效的 access token，使登录态过期后仍能主动撤销会话。

### 工程

- 新增 `.editorconfig`、`.nvmrc`、`CONTRIBUTING.md`、`CODEOWNERS`、PR 模板与 Dependabot 配置。
