# 社区图书角

社区图书角的静态站点：书目列表（`src/index.html`）、图书详情（`src/book.html`）和按需加载的书评区。
用 [Parcel](https://parceljs.org/) 打包，没有后端。

## 命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 本地开发服务器（默认 http://localhost:1234），改了源码自动刷新，浏览器照常能取到 source map |
| `npm run build` | 生产构建，产物在 `dist/`，source map 归档在 `sourcemaps/`（见下文） |
| `npm run trace -- <报告文件>` | 把线上收到的错误报告还原到源码位置，见下文 |
| `npm test` | 单元测试（`node --test`） |

## 发布

`npm run build` 之后，把 `dist/` 整个目录同步到静态托管的站点根目录，访客直接访问 `/index.html`、`/book.html?id=<编号>`。

构建由 `scripts/build.mjs` 包装，保证同步出去的 `dist/` 满足：

- 不含任何 `.map` 文件，也没有 `sourceMappingURL` 注释；Parcel 生成的 source map 里带有 `src/` 源码原文（`sourcesContent`），这些只留在归档里，不会进 `dist/`。
- 产物文件名只由内容决定（`list.<哈希>.js`、`style.<哈希>.css` 等），不含检出目录名；同一份源码在任意名字的检出目录里构建，`dist/` 都逐字节相同。每次构建前会先清空 `dist/`，避免上一次的带哈希旧文件残留。
- 只改注释或空行时，压缩后的内容不变，脚本和样式的文件名、内容都不变。

source map 不能随站点发布，但排查线上错误又要用，所以每次构建会把映射归档到仓库外的 `sourcemaps/`（已在 `.gitignore` 中）：每次构建一个以 UTC 时间命名的目录，并在 `sourcemaps/manifest.json` 登记。该目录随构建机长期保留、只增不删。

## 错误报告

页面上未捕获的异常和未处理的 Promise 拒绝会 POST 到同域的 `/api/errors`（`src/lib/report.js`）。
接收端把每个请求体原样存成一行 JSON，字段有 `page`、`time`、`message`、`stack`。

排查时把收到的报告文件交给 `npm run trace`：

```sh
npm run trace -- reports.jsonl            # 文本输出
npm run trace -- reports.jsonl --json     # JSON 输出
npm run trace -- reports.jsonl --maps <归档目录> --dist <构建目录>
```

它按栈里的脚本文件名（带内容哈希）到 `sourcemaps/` 归档里找映射：选报告 `time` 之前、最早归档该文件名的那次构建，因此同一份脚本之后又重新构建、发布过几次，旧报告仍还原到它发布时的 `src/` 文件、行和列（都从 1 起），书评区懒加载脚本里的错误也一样。归档里找不到时，再退回 `dist/` 中脚本自带的映射。
