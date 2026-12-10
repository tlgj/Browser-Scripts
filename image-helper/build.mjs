// 构建脚本：把 src/ 下的片段按顺序拼接成单文件用户脚本。
//
// 为什么用拼接而不是打包器：
// 源脚本本身就是一个大闭包（IIFE），所有模块共享同一作用域。
// 拆分时只是把代码段切开，不引入 import/export，按顺序拼回去即可，
// 因此不需要任何 npm 依赖，也不需要 node_modules。
//
// 使用：node build.mjs

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, "src");
const outFile = path.join(here, "image-helper.user.js");

// 拼接顺序 = 模块依赖顺序（被依赖的放前面）。
// 拆分阶段在这里增删条目即可，注意保持顺序：meta → 规则 → 核心 → UI → 启动。
const MODULES = ["body.js"];

const NOTICE = [
  "//",
  "// ---------------------------------------------------------------------------",
  "// 此文件由 build.mjs 从 src/ 生成，请勿直接编辑。",
  "// 修改源码请编辑 src/ 下的文件，然后执行：node build.mjs",
  "// ---------------------------------------------------------------------------",
  "",
].join("\n");

const meta = await readFile(path.join(srcDir, "meta.txt"), "utf8");

const parts = [meta.trimEnd() + "\n" + NOTICE];
for (const file of MODULES) {
  const code = await readFile(path.join(srcDir, file), "utf8");
  parts.push(code.trimEnd() + "\n");
}

const output = parts.join("\n");
await writeFile(outFile, output, "utf8");
console.log(
  `built ${path.basename(outFile)}  ${output.split("\n").length} 行  ${Buffer.byteLength(output)} 字节`
);
