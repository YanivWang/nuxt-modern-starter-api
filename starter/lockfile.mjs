import yaml from "js-yaml";

/** 从当前单项目的 pnpm v9 锁文件取子图。生成期间不解析版本，也不要求本机有 registry 缓存。 */
export function lockfileFor(source, manifest) {
  const lock = yaml.load(source);
  const importer = lock?.importers?.["."];
  if (
    lock?.lockfileVersion !== "9.0" ||
    !importer ||
    Object.keys(lock.importers).length !== 1 ||
    !lock.packages ||
    !lock.snapshots
  ) {
    throw new Error("需要单项目的 pnpm v9 锁文件，请检查 pnpm-lock.yaml");
  }

  const selected = {};
  const snapshots = new Set();
  const packages = new Set();
  function include(name, ref) {
    // npm 别名的 ref 直接指向实际包名和版本，例如 string-width-cjs → string-width@4.2.3。
    const key = name + "@" + ref;
    const id = Object.hasOwn(lock.snapshots, key) ? key : ref;
    if (!Object.hasOwn(lock.snapshots, id)) throw new Error("锁文件缺少依赖快照 " + key);
    snapshots.add(id);
  }

  for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
    if (!manifest[group]) continue;
    selected[group] = {};
    for (const [name, specifier] of Object.entries(manifest[group])) {
      const entry = importer[group]?.[name];
      if (entry?.specifier !== specifier) throw new Error("依赖声明与锁文件不一致 " + name);
      selected[group][name] = entry;
      include(name, entry.version);
    }
  }

  // Set 迭代会访问后续加入的快照。相同包的不同 peer 组合共享 packages 中的一条元数据。
  for (const id of snapshots) {
    const packageId = id.split("(", 1)[0];
    if (!Object.hasOwn(lock.packages, packageId)) throw new Error("锁文件缺少包信息 " + packageId);
    packages.add(packageId);
    const snapshot = lock.snapshots[id];
    for (const group of [snapshot.dependencies, snapshot.optionalDependencies]) {
      for (const [name, ref] of Object.entries(group ?? {})) include(name, ref);
    }
  }

  const subset = (entries, ids) => Object.fromEntries(Object.entries(entries).filter(([id]) => ids.has(id)));
  return yaml.dump(
    {
      ...lock,
      importers: { ".": selected },
      packages: subset(lock.packages, packages),
      snapshots: subset(lock.snapshots, snapshots),
    },
    { lineWidth: -1, noRefs: true },
  );
}
