// 构建脚本：把 src/ 下的片段拼接成单文件用户脚本。
//
// 为什么用拼接而不是打包器：
// 源脚本本身就是一个大闭包（IIFE），所有模块共享同一作用域。
// 拆分时只是把代码段切开，不引入 import/export，按顺序拼回去即可，
// 因此不需要任何 npm 依赖，也不需要 node_modules。
//
// 模块内可以用占位行把另一个文件的内容原地嵌入：
//     // @include-module: rules.js
// 这样拆分不会改变代码段的相对顺序，产物可以和拆分前逐字符对齐。
//
// 使用：node build.mjs

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, "src");
const outFile = path.join(here, "image-helper.user.js");

// 顶层拼接顺序：head（IIFE 开头）→ body（全部逻辑）→ tail（IIFE 收尾）
const MODULES = ["head.js", "body.js", "tail.js"];

const INCLUDE_RE = /^[ \t]*\/\/ @include-module:\s*(\S+)[ \t]*$/gm;
const MAX_DEPTH = 5;

const NOTICE = [
  "//",
  "// ---------------------------------------------------------------------------",
  "// 此文件由 build.mjs 从 src/ 生成，请勿直接编辑。",
  "// 修改源码请编辑 src/ 下的文件，然后执行：node build.mjs",
  "// ---------------------------------------------------------------------------",
  "",
].join("\n");

async function render(file, depth = 0) {
  if (depth > MAX_DEPTH) {
    throw new Error(`@include-module 嵌套超过 ${MAX_DEPTH} 层，疑似循环引用：${file}`);
  }
  const text = await readFile(path.join(srcDir, file), "utf8");

  let out = "";
  let lastIndex = 0;
  for (const match of text.matchAll(INCLUDE_RE)) {
    out += text.slice(lastIndex, match.index);
    // 去掉被嵌入文件末尾的换行/空行，分隔统一由父文件中的空行提供，
    // 这样拆分前后产物的空行数量保持一致
    out += (await render(match[1], depth + 1)).replace(/\s+$/, "");
    lastIndex = match.index + match[0].length;
  }
  out += text.slice(lastIndex);
  return out;
}

const meta = await readFile(path.join(srcDir, "meta.txt"), "utf8");

const parts = [meta.trimEnd() + "\n" + NOTICE];
for (const file of MODULES) {
  const code = await render(file);
  parts.push(code.trimEnd() + "\n");
}

const output = parts.join("\n");
await writeFile(outFile, output, "utf8");
console.log(
  `built ${path.basename(outFile)}  ${output.split("\n").length} 行  ${Buffer.byteLength(output)} 字节`
);
