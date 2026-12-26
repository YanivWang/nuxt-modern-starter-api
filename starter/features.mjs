/** 只在创建时求依赖闭包。输出工程不带装配器或运行时功能开关。 */
const dependencies = {
  news: [],
  roles: [],
  "news-write": ["news", "roles"],
  nuxt: ["news-write"],
  images: [],
  chunks: [],
  profile: [],
  "optional-auth": [],
};

export function selectFeatures(requested = []) {
  const enabled = new Set();
  function add(name) {
    if (!Object.hasOwn(dependencies, name))
      throw new Error(`未知模块 ${name}。可选 ${Object.keys(dependencies).join(", ")}`);
    if (enabled.has(name)) return;
    enabled.add(name);
    dependencies[name].forEach(add);
  }
  requested.forEach(add);
  return {
    modules: [...enabled].sort(),
    has(name) {
      switch (name) {
        case "example":
          return false;
        case "files":
          return enabled.has("images") || enabled.has("chunks");
        case "protected-resource":
          return enabled.has("news-write") || enabled.has("chunks");
        case "resources":
          return enabled.has("news") || enabled.has("chunks");
        default:
          if (!Object.hasOwn(dependencies, name)) throw new Error("未知装配标记 " + name);
          return enabled.has(name);
      }
    },
  };
}

// 按最具体的规则优先。完整应用的迁移不能混入新库。
const owners = [
  [
    "example",
    /^(src\/db\/(migrations\/|baseline\.ts)|src\/modules\/(workspace|document)\/|src\/modules\/content\/pricing|tests\/integration\/(product-foundation|content)\.|tests\/unit\/modules\/(document|workspace)\.)/,
  ],
  ["roles", /\/(requireRole\.middleware|require-role\.test|grant-admin)\.ts$/],
  ["optional-auth", /\/optionalAuth\.middleware\.ts$/],
  ["news-write", /\/content-revalidator\.port\.ts$/],
  ["nuxt", /\/revalidation[./]/],
  ["news", /\/(content\/|sequelize-content\.repository\.|content\.service\.|page-snapshot\.)/],
  ["chunks", /\/(local-)?large-upload[.-]/],
  ["images", /\/image-upload\./],
  ["files", /\/(upload\/|storage\/|setup-storage\.)/],
];

export function includeFile(path, selection) {
  const owner = owners.find(([, pattern]) => pattern.test(path));
  return !owner || selection.has(owner[0]);
}

/** 源码是可直接运行的完整示例。共享装配点用整行或成对的区块标记，嵌套时取交集。 */
export function render(source, selection, file) {
  const out = [];
  const stack = [];
  for (const line of source.split(/\r?\n/)) {
    const start = line.match(/^\s*\/\/ @starter ([\w-]+)$/);
    const one = line.match(/^(.*?)\s+\/\/ @only ([\w-]+)$/);
    if (start) stack.push(selection.has(start[1]));
    else if (/^\s*\/\/ @end$/.test(line)) {
      if (stack.pop() === undefined) throw new Error(`${file} 多余的 @end`);
    } else if (one) {
      if (selection.has(one[2]) && !stack.includes(false)) out.push(one[1]);
    } else {
      if (/\/\/ @(starter|end|only)\b/.test(line)) throw new Error(`${file} 装配标记格式错误 ${line}`);
      if (!stack.includes(false)) out.push(line);
    }
  }
  if (stack.length) throw new Error(`${file} 缺少 @end`);
  return out.join("\n");
}

export function migrations(name, selection) {
  const schema = ["roles", "profile", "news"].filter(selection.has).join("-") || "base";
  const source = [
    "starter/baseline/20260704120000-create-users-and-user-profiles.ts.in",
    "src/db/migrations/20260704123000-create-user-refresh-tokens.ts",
    "src/db/migrations/20260830100000-add-refresh-token-family.ts",
  ];
  if (selection.has("roles")) source.push("src/db/migrations/20260902100000-add-user-role.ts");
  if (selection.has("news")) source.push("starter/baseline/20260903100000-create-news-articles.ts.in");
  return source.map((file) => {
    const id = file.split("/").at(-1).replace(/\.in$/, "");
    // 每个项目的首个迁移携带应用和表结构身份，错误指向其他数据库时在 DDL 前拒绝。
    return { file, id: id.replace("-create-users-and-user-profiles", `-starter-${name}--${schema}`) };
  });
}
