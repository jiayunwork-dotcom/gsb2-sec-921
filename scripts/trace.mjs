#!/usr/bin/env node
// 把 /api/errors 收到的错误报告还原到源码位置。
//
//   npm run trace -- <报告文件> [--dist <目录>] [--json]
//
// 报告文件每行一条 JSON（接收端原样保存的请求体），至少有 message 和 stack。
// 栈里每一帧按脚本文件名到构建目录（默认 dist）找对应的脚本和它的 source map，
// 输出源码文件、行、列（都从 1 起）；找不到映射的帧原样输出并标出 unresolved。

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SourceMapConsumer } from 'source-map';

const V8_FRAME = /^\s*at (?:async )?(?:(.*?) \()?((?:[a-z][\w+.-]*:)?[^\s()]+?):(\d+):(\d+)\)?\s*$/i;
const GECKO_FRAME = /^\s*(.*?)@(.+?):(\d+):(\d+)\s*$/;

export function parseStack(stack) {
  const frames = [];
  for (const line of String(stack || '').split('\n')) {
    const match = V8_FRAME.exec(line) || GECKO_FRAME.exec(line);
    if (!match) {
      continue;
    }
    frames.push({
      fn: match[1] || null,
      url: match[2],
      line: Number(match[3]),
      column: Number(match[4]),
    });
  }
  return frames;
}

export function scriptName(url) {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = url.split(/[?#]/)[0];
  }
  return path.posix.basename(pathname);
}

async function readOptional(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

function mapReference(code) {
  const matches = [...code.matchAll(/[#@] sourceMappingURL=([^\s'"*]+)/g)];
  return matches.length ? matches[matches.length - 1][1] : null;
}

async function loadConsumer(distDir, name, cache) {
  if (cache.has(name)) {
    return cache.get(name);
  }
  let consumer = null;
  const code = await readOptional(path.join(distDir, name));
  const reference = code && mapReference(code);
  if (reference && !reference.startsWith('data:')) {
    const raw = await readOptional(path.join(distDir, path.dirname(name), reference));
    consumer = raw ? await new SourceMapConsumer(JSON.parse(raw)) : null;
  }
  cache.set(name, consumer);
  return consumer;
}

function restoreFrame(frame, consumer) {
  if (!consumer) {
    return { ...frame, resolved: false };
  }
  // 栈里的列从 1 起，source map 的列从 0 起。
  const pos = consumer.originalPositionFor({ line: frame.line, column: frame.column - 1 });
  if (!pos.source) {
    return { ...frame, resolved: false };
  }
  return {
    fn: pos.name || frame.fn,
    source: pos.source,
    line: pos.line,
    column: pos.column + 1,
    resolved: true,
  };
}

export async function traceReports(reports, { distDir = 'dist' } = {}) {
  const cache = new Map();
  const results = [];
  try {
    for (const report of reports) {
      const frames = [];
      for (const frame of parseStack(report.stack)) {
        const consumer = await loadConsumer(distDir, scriptName(frame.url), cache);
        frames.push(restoreFrame(frame, consumer));
      }
      results.push({ page: report.page || null, message: report.message || '', frames });
    }
  } finally {
    for (const consumer of cache.values()) {
      consumer?.destroy();
    }
  }
  return results;
}

export function parseReports(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`第 ${index + 1} 行不是合法的 JSON`);
      }
    });
}

function formatResult(result, index) {
  const lines = [`#${index + 1} ${result.page || '(unknown page)'}  ${result.message}`];
  for (const frame of result.frames) {
    const where = frame.resolved
      ? `${frame.source}:${frame.line}:${frame.column}`
      : `unresolved ${frame.url}:${frame.line}:${frame.column}`;
    lines.push(`    at ${frame.fn || '<anonymous>'}  ${where}`);
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const args = { file: null, distDir: 'dist', json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dist') {
      args.distDir = argv[++i];
    } else if (argv[i] === '--json') {
      args.json = true;
    } else if (!args.file) {
      args.file = argv[i];
    } else {
      throw new Error(`多余的参数：${argv[i]}`);
    }
  }
  if (!args.file || !args.distDir) {
    throw new Error('用法：npm run trace -- <报告文件> [--dist <目录>] [--json]');
  }
  return args;
}

async function main(argv) {
  const args = parseArgs(argv);
  const reports = parseReports(await readFile(args.file, 'utf8'));
  const results = await traceReports(reports, { distDir: args.distDir });
  if (args.json) {
    process.stdout.write(JSON.stringify(results, null, 2) + '\n');
  } else {
    process.stdout.write(results.map(formatResult).join('\n\n') + '\n');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`trace: ${error.message}\n`);
    process.exitCode = 1;
  });
}
