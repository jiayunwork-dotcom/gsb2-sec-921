#!/usr/bin/env node
// 把 /api/errors 收到的错误报告还原到源码位置。
//
//   npm run trace -- <报告文件> [--dist <目录>] [--maps <目录>] [--json]
//
// 报告文件每行一条 JSON（接收端原样保存的请求体），至少有 message 和 stack。
// 栈里每一帧按脚本文件名找对应的 source map：优先到构建归档目录（默认
// sourcemaps，由 scripts/build.mjs 在每次构建时写入）按报告的 time 选出
// 报告发出前最近一次、且归档里确实带有所需映射的构建，因此同一检出目录
// 之后再发布也不影响旧报告；归档里找不到时再退回构建目录（默认 dist）
// 里脚本自带的映射。输出源码文件、行、列（都从 1 起）；找不到映射的帧
// 原样输出并标出 unresolved。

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

// 选出归档里带有所需映射的构建。栈帧里的脚本文件名带内容哈希：改了代码
// 之后哈希会变，新文件名只可能出现在后续构建中；而只改注释/空行时产物
// 哈希不变，同一个文件名会被之后的多次构建重复归档，但线上跑的始终是
// 第一次以这个文件名发布出去的那份产物——因此选“最早”带该映射的构建，
// 才能把只在旧构建里出现的文件名还原到它发布时的源码行。reportTime 仅
// 用来界定候选范围：不会选用报告发出之后才产生的构建；报告没时间则在
// 全部构建里找。
export function selectBuildId(builds, reportTime, mapName) {
  if (!builds.length) {
    return null;
  }
  const candidates = reportTime ? builds.filter((build) => build.time <= reportTime) : builds;
  const pool = (candidates.length ? candidates : builds).slice();
  // 显式按构建时间取最早，不依赖 manifest 的书写顺序。
  pool.sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  const chosen = pool.find((build) => !mapName || build.maps.includes(mapName));
  return chosen ? chosen.id : null;
}

function loadManifest(mapsDir, cache) {
  if (cache.manifest) {
    return cache.manifest;
  }
  cache.manifest = readOptional(path.join(mapsDir, 'manifest.json')).then((raw) => {
    if (!raw) {
      return { builds: [] };
    }
    const manifest = JSON.parse(raw);
    return { builds: Array.isArray(manifest.builds) ? manifest.builds : [] };
  });
  return cache.manifest;
}

async function loadArchivedConsumer(mapsDir, name, reportTime, cache) {
  const { builds } = await loadManifest(mapsDir, cache);
  const mapName = `${name}.map`;
  const buildId = selectBuildId(builds, reportTime, mapName);
  if (!buildId) {
    return null;
  }
  const raw = await readOptional(path.join(mapsDir, buildId, mapName));
  if (!raw) {
    return null;
  }
  return new SourceMapConsumer(JSON.parse(raw));
}

async function loadBundledConsumer(distDir, name) {
  const code = await readOptional(path.join(distDir, name));
  const reference = code && mapReference(code);
  if (reference && !reference.startsWith('data:')) {
    const raw = await readOptional(path.join(distDir, path.dirname(name), reference));
    return raw ? new SourceMapConsumer(JSON.parse(raw)) : null;
  }
  return null;
}

async function loadConsumer(distDir, mapsDir, name, reportTime, cache) {
  const key = `${name}::${reportTime || ''}`;
  if (cache.consumers.has(key)) {
    return cache.consumers.get(key);
  }
  let consumer = await loadArchivedConsumer(mapsDir, name, reportTime, cache);
  if (!consumer) {
    consumer = await loadBundledConsumer(distDir, name);
  }
  cache.consumers.set(key, consumer);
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

export async function traceReports(reports, { distDir = 'dist', mapsDir = 'sourcemaps' } = {}) {
  const cache = { consumers: new Map() };
  const results = [];
  try {
    for (const report of reports) {
      const frames = [];
      for (const frame of parseStack(report.stack)) {
        const consumer = await loadConsumer(distDir, mapsDir, scriptName(frame.url), report.time || null, cache);
        frames.push(restoreFrame(frame, consumer));
      }
      results.push({ page: report.page || null, message: report.message || '', frames });
    }
  } finally {
    for (const consumer of cache.consumers.values()) {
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
  const args = { file: null, distDir: 'dist', mapsDir: 'sourcemaps', json: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--dist') {
      args.distDir = argv[++i];
    } else if (argv[i] === '--maps') {
      args.mapsDir = argv[++i];
    } else if (argv[i] === '--json') {
      args.json = true;
    } else if (!args.file) {
      args.file = argv[i];
    } else {
      throw new Error(`多余的参数：${argv[i]}`);
    }
  }
  if (!args.file || !args.distDir || !args.mapsDir) {
    throw new Error('用法：npm run trace -- <报告文件> [--dist <目录>] [--maps <目录>] [--json]');
  }
  return args;
}

async function main(argv) {
  const args = parseArgs(argv);
  const reports = parseReports(await readFile(args.file, 'utf8'));
  const results = await traceReports(reports, { distDir: args.distDir, mapsDir: args.mapsDir });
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
