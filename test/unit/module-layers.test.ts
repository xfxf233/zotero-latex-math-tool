/**
 * 目录分层校验：import 图无环，且跨目录 import 落在白名单内。
 *
 * 规则表对应 .agents/notes/module-layout.md。
 *
 * 谁在什么时候读它：改目录结构、或在别的模块里新增 import 之后，跑 `npm run test:layers`。
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const SRC_DIR = path.join(REPO_ROOT, "src");

const LAYER_RULES: Record<string, { allowed: string[] }> = {
  // 入口与门面：只 import 别人，谁都不许 import 它们。
  root: { allowed: ["*"] },
  richText: { allowed: [] },
  kernel: { allowed: ["richText"] },
  pdf: { allowed: ["kernel", "richText"] },
  annotations: { allowed: ["kernel", "pdf", "richText"] },
  edit: { allowed: ["kernel", "pdf", "annotations", "richText"] },
  render: { allowed: ["kernel", "pdf", "annotations", "edit", "richText"] },
  insert: {
    allowed: ["kernel", "pdf", "annotations", "edit", "render", "richText"],
  },
  reader: {
    allowed: ["kernel", "pdf", "annotations", "render", "insert", "richText"],
  },
  // dev-only 诊断：可 import 任何目录，但只在开发构建里有输出（调用点包 __env__ 分支，
  // 或函数内部早退）。
  dev: { allowed: ["*"] },
  utils: { allowed: [] },
};

/** 任何切面都可以 import 的目录。 */
const ALWAYS_ALLOWED = new Set(["utils", "dev"]);

function listSourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listSourceFiles(full));
    } else if (entry.name.endsWith(".ts")) {
      files.push(full);
    }
  }
  return files;
}

function toKey(file: string): string {
  return path.relative(REPO_ROOT, file).split(path.sep).join("/");
}

function layerOf(key: string): string {
  const segments = key.split("/");
  return segments.length === 2 ? "root" : segments[1];
}

function relativeSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  const fromPattern = /\bfrom\s*["']([^"']+)["']/g;
  const bareImportPattern = /\bimport\s*["']([^"']+)["']/g;
  for (const pattern of [fromPattern, bareImportPattern]) {
    for (const match of source.matchAll(pattern)) {
      if (match[1].startsWith(".")) {
        specifiers.push(match[1]);
      }
    }
  }
  return specifiers;
}

const fileKeys = listSourceFiles(SRC_DIR).map(toKey).sort();
const knownFiles = new Set(fileKeys);
const edges = new Map<string, string[]>(fileKeys.map((key) => [key, []]));
const unresolved: string[] = [];

for (const key of fileKeys) {
  const source = fs.readFileSync(path.join(REPO_ROOT, key), "utf8");
  for (const specifier of relativeSpecifiers(source)) {
    let target = path.posix.normalize(
      path.posix.join(path.posix.dirname(key), specifier),
    );
    if (!target.startsWith("src/")) {
      continue; // typings/ 下的类型声明、package.json 等仓库内资源
    }
    if (!path.posix.extname(target)) {
      target += ".ts";
    }
    if (!target.endsWith(".ts")) {
      continue; // css / woff2 等资源
    }
    if (knownFiles.has(target)) {
      edges.get(key)?.push(target);
    } else {
      unresolved.push(`${key} → ${specifier}`);
    }
  }
}

/** Tarjan 强连通分量：返回所有成员数 > 1 的分量。 */
function findCycles(graph: Map<string, string[]>): string[][] {
  let nextIndex = 0;
  const index = new Map<string, number>();
  const lowLink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  const visit = (node: string): void => {
    index.set(node, nextIndex);
    lowLink.set(node, nextIndex);
    nextIndex += 1;
    stack.push(node);
    onStack.add(node);

    for (const next of new Set(graph.get(node) ?? [])) {
      if (!index.has(next)) {
        visit(next);
        lowLink.set(node, Math.min(lowLink.get(node)!, lowLink.get(next)!));
      } else if (onStack.has(next)) {
        lowLink.set(node, Math.min(lowLink.get(node)!, index.get(next)!));
      }
    }

    if (lowLink.get(node) !== index.get(node)) {
      return;
    }
    const component: string[] = [];
    let popped: string;
    do {
      popped = stack.pop()!;
      onStack.delete(popped);
      component.push(popped);
    } while (popped !== node);
    if (component.length > 1) {
      cycles.push(component.sort());
    }
  };

  for (const node of graph.keys()) {
    if (!index.has(node)) {
      visit(node);
    }
  }
  return cycles;
}

const cycles = findCycles(edges);
const edgeCount = [...edges.values()].reduce(
  (total, targets) => total + targets.length,
  0,
);
const unregisteredCount = fileKeys.filter(
  (key) => LAYER_RULES[layerOf(key)] === undefined,
).length;

const violations: string[] = [];
for (const [from, targets] of edges) {
  const fromLayer = layerOf(from);
  const rule = LAYER_RULES[fromLayer];
  if (rule === undefined) {
    violations.push(`${from}（目录 ${fromLayer} 没登记在 LAYER_RULES）`);
    continue;
  }
  for (const to of targets) {
    const toLayer = layerOf(to);
    if (toLayer === fromLayer || ALWAYS_ALLOWED.has(toLayer)) {
      continue;
    }
    if (rule.allowed.includes("*") || rule.allowed.includes(toLayer)) {
      continue;
    }
    violations.push(`${from} → ${to}（${fromLayer} 不许 import ${toLayer}）`);
  }
}

console.log(
  `[module-layers] ${fileKeys.length} 个文件、${edgeCount} 条 import 边、` +
    `${unregisteredCount} 个未登记目录的文件`,
);

test("相对 import 都能解析到 src 下的文件", () => {
  assert.deepEqual(unresolved, []);
});

test("import 图无环", () => {
  assert.deepEqual(
    cycles,
    [],
    `出现 import 环：\n${cycles.map((cycle) => cycle.join(" → ")).join("\n")}`,
  );
});

test("跨目录 import 落在白名单内", () => {
  assert.deepEqual(violations, [], `违反目录规则：\n${violations.join("\n")}`);
});
