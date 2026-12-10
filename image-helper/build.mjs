// 构建脚本：把 src/ 下的片段拼接成单文件用户脚本。
//
// 为什么用拼接而不是打包器：
// 源脚本本身就是一个大闭包（IIFE），所有模块共享同一作用域。
// 拆分时只是把代码段切开，不引入 import/export，按顺序拼回去即可，
// 因此不需要任何 npm 依赖，也不需要 node_modules。
//
// 两种占位机制：
//   1) 嵌入另一个 JS 片段，原地展开：
//        // @include-module: rules.js
//   2) 内嵌整份 CSS 为字符串字面量（构建时转义）：
//        style.textContent = /* @inline-css styles.css */ "";
//
// 使用：node build.mjs

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.join(here, "src");
const outFile = path.join(here, "image-helper.user.js");

// 顶层拼接顺序：只有 ui.js；IIFE 的头尾由本脚本自动包裹
const MODULES = ["ui.js"];

const IIFE_HEAD = '(function () {\n  "use strict";\n';
const IIFE_TAIL = "})();\n";

const INCLUDE_RE = /^[ \t]*\/\/ @include-module:\s*(\S+)[ \t]*$/gm;
const INLINE_CSS_RE = /\/\*\s*@inline-css\s+(\S+)\s*\*\/\s*""/g;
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

// 把 /* @inline-css xxx.css */ "" 替换成 JSON 字符串字面量，
// 转义交给 JSON.stringify，CSS 里的引号和换行都会被安全处理
async function inlineCss(text) {
  let out = "";
  let lastIndex = 0;
  for (const match of text.matchAll(INLINE_CSS_RE)) {
    out += text.slice(lastIndex, match.index);
    const css = await readFile(path.join(srcDir, match[1]), "utf8");
    out += JSON.stringify(css);
    lastIndex = match.index + match[0].length;
  }
  out += text.slice(lastIndex);
  return out;
}

const meta = await readFile(path.join(srcDir, "meta.txt"), "utf8");

const parts = [meta.trimEnd() + "\n" + NOTICE];
parts.push(IIFE_HEAD);
for (const file of MODULES) {
  parts.push((await render(file)).trimEnd() + "\n");
}
parts.push(IIFE_TAIL);

const output = await inlineCss(parts.join("\n"));
await writeFile(outFile, output, "utf8");
console.log(
  `built ${path.basename(outFile)}  ${output.split("\n").length} 行  ${Buffer.byteLength(output)} 字节`
);
