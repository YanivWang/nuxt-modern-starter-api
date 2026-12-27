# 公开内容模块

公开内容模块位于 `src/modules/content/`，为 Nuxt 前端营销页提供新闻与定价页数据。读接口允许匿名访问，写接口需要管理员身份。生成工程可以单独选用只读新闻，定价和种子数据仅在示例中保留。

## 文件职责

```text
src/modules/content/
  content.routes.ts
    注册 /api/v1/content/news、/api/v1/content/pricing 路由

  content.schema.ts
    列表/详情/定价 query、slug、创建与更新 body 的 Zod 校验

  content.contract.ts
    双语新闻原文、单语摘要/详情、定价页响应契约与 DTO 类型

  content.controller.ts
    HTTP 层：解析 locale、调用 service、把空返回值映射为 404/409

  content.service.ts
    locale 解析、本地化映射，并在写操作成功后触发 ContentRevalidator

  news-article.model.ts
    NewsArticles 模型：双语字段以 JSON 列整体存放

  pricing.data.ts
    完整示例的静态套餐数据

  pricing.ts
    根据 locale 将静态套餐数据映射为 LocalizedPricingPage

  index.ts
    模块公开入口：createContentModule() 接收两个 Port 并返回 routes/service
```

相关工具：

```text
src/modules/content/ports/
  content-repository.port.ts
  content-revalidator.port.ts
src/infrastructure/content/sequelize-content.repository.ts
src/infrastructure/revalidation/nuxt-content-revalidator.ts
  新闻变更后通知 Nuxt 清除 SWR 页面缓存
```

新闻是 MySQL 表（`NewsArticles`，在 `src/db/models.ts` 注册）；定价仍是随构建发布的静态常量，它没有写接口。接入 CMS 时，实现一个新的 `ContentRepository` Adapter 并在 `src/runtime.ts` 替换即可，`content.service.ts` 和 HTTP 契约都不需要改。

## 对外接口

| 方法     | 路径                         | 鉴权  | 说明             |
| -------- | ---------------------------- | ----- | ---------------- |
| `GET`    | `/api/v1/content/news`       | 否    | 本地化新闻列表   |
| `GET`    | `/api/v1/content/news/:slug` | 否    | 本地化新闻详情   |
| `GET`    | `/api/v1/content/pricing`    | 否    | 本地化定价页内容 |
| `POST`   | `/api/v1/content/news`       | admin | 创建新闻         |
| `PATCH`  | `/api/v1/content/news/:slug` | admin | 更新新闻         |
| `DELETE` | `/api/v1/content/news/:slug` | admin | 删除新闻         |

读接口公开访问；写接口（`POST` / `PATCH` / `DELETE`）挂 `authMiddleware` + `requireAdmin` 两层。

只校验「已登录」是不够的：这些接口改的是所有匿名访客都会看到的公开内容，不是调用者自己的资源，
只挂认证等于任何人注册一个账号就能删掉全站新闻。普通登录账号访问写接口会拿到 `403 需要管理员权限`。

角色存在 `Users.role`（`user` / `admin`，默认 `user`），由授权中间件**每次请求现查**——
从 JWT 读的话，撤销管理员之后他手上的 access token 还能当管理员用到过期为止。

全新部署里没有任何管理员，写接口对所有人关闭。授予方式：

```bash
pnpm db:grant-admin <username>
```

## 本地化规则

支持语言：

- `zh-CN`（默认）
- `en-US`

locale 解析顺序（`resolveLocale()`）：

1. query `locale` 若为 `zh-CN` 或 `en-US`，优先使用。
2. 否则看 `Accept-Language`：以 `en` 开头则用 `en-US`。
3. 其余情况回退 `zh-CN`。

列表项返回本地化后的：

- `slug`
- `title`
- `description`
- `publishedAt`

详情额外返回本地化后的 `body`（字符串数组，每段一段正文）。

定价页返回本地化后的页面文案、`plans` 与 `includes`。

## 数据存储边界

新闻和定价的存储方式不同，因为它们是两类东西：

- 新闻：MySQL 表 `NewsArticles`。它有 `POST`/`PATCH`/`DELETE` 写接口、管理员鉴权和缓存失效回调，
  是运营数据，必须跨重启、跨实例一致。初始四篇由迁移 `20260903100000-create-news-articles` 写入。
- 定价：`pricing.data.ts` 的 `pricingPageContent` 静态常量。它没有写接口，
  是随构建一起发布的站点配置；建表只会多出一份需要同步的副本。

新闻的双语字段（`title` / `description` / `body`）以 JSON 列整体存放，
而不是「一行一语言」：契约要求写接口回显完整双语原文，拆行会让每次读写都要做聚合。

`publishedAt` 存字符串而不是 `DATEONLY`。契约把它定义为不透明字符串，
换成日期类型会在读回时被驱动重新格式化，响应体与 OpenAPI 对不上。

`slug` 最长 120 个字符，`publishedAt` 最长 32 个字符。创建和更新共用对应的校验规则，超出长度返回 400。

列表按 `publishedAt DESC, createdAt DESC, id DESC` 排序。发布时间和入库时间相同的文章按唯一 ID 排序。

`GET /content/news` 分页返回，`limit` 默认 20、上限 100，`offset` 默认 0，
响应 `data` 含 `articles` 与 `pagination`（`total` / `limit` / `offset` / `hasMore`）。
参数与 `GET /projects` 共用 `shared/http/pagination.ts` 的同一份约定，内容模块不另立一套。

`hasMore` 由服务端按「offset + 本页实际条数 < total」算好下发。用本页实际条数而不是 `limit`：
最后一页不足一页时，按 `limit` 算会多报一页，消费方会白发一次请求。

`findAndCountAll` 会发出两条 SQL。每次请求在同一个 `REPEATABLE READ` 只读事务内查询总数和本页数据，确保二者共享快照。不同分页请求之间若发生增删，`offset` 对应的位置仍可能变化。

## 读接口示例

### 新闻列表

```text
GET /api/v1/content/news?locale=zh-CN
```

成功响应：

```json
{
  "code": 200,
  "message": "获取新闻列表成功",
  "data": {
    "articles": [
      {
        "slug": "starter-release",
        "title": "Nuxt Modern Starter v0.1 正式发布",
        "description": "...",
        "publishedAt": "2026-07-04"
      }
    ],
    "pagination": {
      "total": 4,
      "limit": 20,
      "offset": 0,
      "hasMore": false
    }
  }
}
```

### 新闻详情

```text
GET /api/v1/content/news/starter-release
```

未知 slug 返回 `404 新闻不存在`。

### 定价页

```text
GET /api/v1/content/pricing
```

成功响应 `data.pricing` 包含：

- `eyebrow` / `title` / `lead` / `note`
- `plans`：方案列表（含 `key`、`featured`、`ctaPath`、本地化文案与 `features`）
- `includes`：包含项区块

## 写接口

### 创建新闻

```text
POST /api/v1/content/news
Authorization: Bearer <accessToken>
```

请求体：

```json
{
  "slug": "my-news",
  "title": { "zh-CN": "中文标题", "en-US": "English title" },
  "description": { "zh-CN": "中文摘要", "en-US": "English summary" },
  "body": {
    "zh-CN": ["第一段"],
    "en-US": ["First paragraph"]
  },
  "publishedAt": "2026-07-08"
}
```

字段规则：

- `slug`：小写字母、数字与连字符，形如 `a-b-1`。
- `title` / `description`：必须同时提供 `zh-CN` 与 `en-US` 非空字符串。
- `body`：两侧语言各至少一段非空字符串。
- `publishedAt`：非空字符串。

成功时 HTTP 状态为 `201`，业务信封 `code` 为 `200`，`data.article` 为完整双语原文（未按 locale 折叠）。

slug 已存在时返回 `409 新闻 slug 已存在`。

### 更新新闻

```text
PATCH /api/v1/content/news/:slug
```

body 至少提供一个字段：`title`、`description`、`body`、`publishedAt`。

成功时 `data.article` 为更新后的完整双语原文（与创建接口相同，未按 locale 折叠）。

不存在返回 `404 新闻不存在`。

### 删除新闻

```text
DELETE /api/v1/content/news/:slug
```

成功返回 `data: null`；不存在返回 `404`。

## Nuxt 缓存失效

创建、更新、删除新闻成功后，`content.service.ts` 会调用注入的 `ContentRevalidator`：

```text
revalidator.revalidateNews(slug)
```

当前 Adapter 是 `src/infrastructure/revalidation/nuxt-content-revalidator.ts`，它用 `getNewsRevalidatePaths(slug)` 展开路径后向 Nuxt 发送：

```text
POST {NUXT_REVALIDATE_URL}
Header: x-revalidate-secret: {REVALIDATE_SECRET}
Body: { "paths": ["/news", "/news/{slug}", "/en/news", "/en/news/{slug}"] }
```

配置来自环境变量：

| 变量                  | 说明                                       |
| --------------------- | ------------------------------------------ |
| `NUXT_REVALIDATE_URL` | Nuxt revalidate 接口地址；未配置则静默跳过 |
| `REVALIDATE_SECRET`   | 与前端约定的密钥；未配置则静默跳过         |

`NEWS_PATHS` 可指定逗号分隔的列表页路径，默认是 `/news,/en/news`。每篇新闻会同时刷新列表与对应的详情路径。

地址与凭据只要有一个缺失，Adapter 就直接返回、不发请求也不写日志。只有请求发出后失败（非 2xx 或异常）才会记 `revalidate_failed` warning，且不影响新闻写接口本身的成功响应。

## 与前端协作

`nuxt-modern-starter` 公开站新闻页与定价页通过这些接口拉取本地化内容；新闻变更后依赖 revalidate 清 SWR 缓存。

本地联调时，`.env.development` 通常包含：

```ini
NUXT_REVALIDATE_URL=http://localhost:3000/api/revalidate
REVALIDATE_SECRET=dev_revalidate_secret_replace_with_random_string
```

密钥需与前端一致。

## 测试现状

- `tests/unit/modules/content.service.test.ts` 与 `tests/unit/infrastructure/sequelize-content.repository.test.ts` 覆盖本地化解析、分页排序与仓储映射。
- `tests/unit/infrastructure/revalidation.test.ts` 覆盖 Nuxt Adapter 的路径展开、请求与未配置跳过逻辑。
- `tests/integration/content.integration.test.ts` 覆盖公开读接口、分页、未知 slug 404、管理员写操作权限与 revalidate 请求。
- `tests/integration/response-contract.integration.test.ts` 与 `tests/integration/error-contract.integration.test.ts` 覆盖读写响应与错误码契约。

## 常见扩展方式

### 换成数据库或 CMS

建议：

1. 保留现有路由与响应 envelope。
2. 新增一个实现 `ContentRepository` 的 Adapter（CMS 或其他数据源），替换 `createSequelizeContentRepository()`。
3. 在 `src/runtime.ts` 注入新 Adapter；`revalidateNews` 的触发逻辑留在 service，不需要改。
4. 同步 OpenAPI 与集成测试。

### 增加更多公开页内容

可按同样模式增加例如 FAQ、帮助中心等只读接口。判据是有没有写接口：
只读的站点文案放静态常量即可，一旦要在运行时被改写，就该建表。
