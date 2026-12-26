/** 只复制交付所需的配置，模板变动导致关键替换失效时立即失败。 */
export function packageFor(pkg, name, { has }) {
  pkg.name = name;
  delete pkg.scripts["create:starter"];
  for (const key of Object.keys(pkg.scripts)) if (key.startsWith("docs:")) delete pkg.scripts[key];
  delete pkg.devDependencies.vitepress;
  if (!has("files")) {
    delete pkg.dependencies.multer;
    delete pkg.devDependencies["@types/multer"];
  }
  if (!has("roles")) delete pkg.scripts["db:grant-admin"];
  return JSON.stringify(pkg, null, 2);
}

export function configure(path, source, name, { has }, port) {
  let text = source
    .replaceAll("nuxt-modern-starter-api", name)
    .replaceAll("nuxt_modern_starter_api", name.replaceAll("-", "_"))
    .replaceAll("Nuxt Modern Starter API", name);
  function change(from, to) {
    if (!text.includes(from)) throw new Error(`${path} 缺少配置 ${from}`);
    text = text.replaceAll(from, to);
  }
  if (path.startsWith(".env") || path === "docker/docker-compose.yaml") {
    text = text
      .split("\n")
      .filter((line) => {
        if (!has("files") && /STATIC_RATE_LIMIT_|^# (\/uploads|记在 API)/.test(line)) return false;
        if (!has("chunks") && /UPLOAD_TEMP_RETENTION_HOURS|^# 大文件上传临时分片/.test(line)) return false;
        if (!has("nuxt") && /NEWS_PATHS|NUXT_REVALIDATE_URL|REVALIDATE_SECRET/.test(line)) return false;
        return true;
      })
      .join("\n");
  }
  if (path.startsWith(".env")) {
    text = text
      .replace(/^(NUXT_REVALIDATE_URL|REVALIDATE_SECRET)=.*$/gm, "$1=")
      .replace(/^# 存量服务.*\n/m, "")
      .replace(/^REDIS_NAMESPACE=$/m, "REDIS_NAMESPACE=" + name);
    if (path === ".env.test") text += `\nREDIS_NAMESPACE=${name}\n`;
    else change("GATEWAY_HOST_PORT=2027", `GATEWAY_HOST_PORT=${port}`);
    if (path !== ".env.production.example") {
      change("DB_PORT=3306", `DB_PORT=${port + 1}`);
      change("127.0.0.1:6379", `127.0.0.1:${port + 2}`);
      change("\nPORT=3000", `\nPORT=${port + 4}`);
    }
    if (path === ".env.example") {
      change("MYSQL_HOST_PORT=3306", `MYSQL_HOST_PORT=${port + 1}`);
      change("REDIS_HOST_PORT=6379", `REDIS_HOST_PORT=${port + 2}`);
      change("DEBUG_HOST_PORT=9229", `DEBUG_HOST_PORT=${port + 3}`);
    }
  }
  if (path === ".github/workflows/ci.yml")
    change("          APP_ENV: test", "          DB_PORT: 3306\n          APP_ENV: test");
  if (path === "nodemon.json") {
    const config = JSON.parse(text);
    config.ignore = config.ignore.filter(
      (value) =>
        !value.includes("docs-site") &&
        (has("files") || !value.startsWith("uploads/")) &&
        (has("chunks") || !value.startsWith(".data/")),
    );
    return JSON.stringify(config);
  }
  if (path === "tests/integration/support/test-runtime.ts") {
    const expected = name.replaceAll("-", "_") + "_test";
    change(
      "  const probe =",
      `  if (DB_NAME !== "${expected}") throw new Error("此项目集成测试仅允许 ${expected}");
  const probe =`,
    );
  }
  if (path === "src/openapi.ts") {
    const ports = { 2027: port, 3000: port + 4 };
    text = text.replace(/127\.0\.0\.1:(2027|3000)\b/g, (_, value) => "127.0.0.1:" + ports[value]);
  }
  if (path === "src/env.ts")
    change(
      "const namespace = trimUnset(process.env.REDIS_NAMESPACE);",
      `const namespace = trimUnset(process.env.REDIS_NAMESPACE) ?? "${name}";`,
    );
  if (path === "docker/docker-compose.yaml") {
    if (!has("chunks")) {
      change("      - app_data:/app/.data\n", "");
      change("  app_data:\n", "");
    }
    if (!has("files")) {
      change("    volumes:\n      - app_uploads:/app/uploads\n", "");
      change("  app_uploads:\n", "");
    }
    change("MySQL、Redis、uploads 和 .data", "已启用的服务");
  }
  if (path === "docker/Dockerfile") {
    if (!has("files")) change("  && mkdir -p /app/uploads /app/.data \\\n", "");
    else if (!has("chunks")) change(" /app/.data", "");
  }
  if (path === "docker/nginx/gateway.docker.conf") {
    // 每片 8 MiB，图片至多 9 × 8 MiB；预留 multipart 边界。
    change("1100M", has("images") ? "74M" : has("chunks") ? "10M" : "2M");
    if (!has("files")) {
      const start = text.indexOf("        location /uploads/");
      const end = text.indexOf("        location = /openapi.yaml");
      if (start < 0 || end <= start) throw new Error("无法定位静态网关配置");
      text = (text.slice(0, start) + text.slice(end)).replace("、/uploads", "");
    }
  }
  if ([".dockerignore", ".prettierignore", ".gitignore", "eslint.config.js"].includes(path)) {
    text = text
      .split("\n")
      .filter(
        (line) =>
          !line.includes("docs-site/") &&
          (has("chunks") || !line.includes(".data")) &&
          (has("files") || !line.includes("uploads")),
      )
      .join("\n");
    if (path === "eslint.config.js")
      text = text.replace("projectService: {\n        },", 'projectService: { allowDefaultProject: ["*.config.ts"] },');
  }
  return text;
}
