# 社区图书角

社区图书角的静态站点：书目列表（`src/index.html`）、图书详情（`src/book.html`）和按需加载的书评区。
用 [Parcel](https://parceljs.org/) 打包，没有后端。

## 命令

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 本地开发服务器（默认 http://localhost:1234），改了源码自动刷新 |
| `npm run build` | 生产构建，产物在 `dist/` |
| `npm run trace -- <报告文件>` | 把线上收到的错误报告还原到源码位置，见下文 |
| `npm test` | 单元测试（`node --test`） |

## 发布

`npm run build` 之后，把 `dist/` 整个目录同步到静态托管的站点根目录，访客直接访问 `/index.html`、`/book.html?id=<编号>`。

## 错误报告

页面上未捕获的异常和未处理的 Promise 拒绝会 POST 到同域的 `/api/errors`（`src/lib/report.js`）。
接收端把每个请求体原样存成一行 JSON，字段有 `page`、`time`、`message`、`stack`。

排查时把收到的报告文件交给 `npm run trace`：

```sh
npm run trace -- reports.jsonl            # 文本输出
npm run trace -- reports.jsonl --json     # JSON 输出
npm run trace -- reports.jsonl --dist <构建目录>
```

它按栈里的脚本文件名到构建目录找脚本和它的 source map，把每一帧还原成 `src/` 下的文件、行和列（都从 1 起）。
