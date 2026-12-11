#!/usr/bin/env node
// 生产构建：在 Parcel 构建之后做两件事。
//
// 1. 把 Parcel 生成的 source map 原样归档到仓库外的 sourcemaps/ 目录（在
//    .gitignore 里），按“构建 ID（UTC 时间戳）/脚本文件名”存放，并在
//    sourcemaps/manifest.json 里登记每次构建。线上报错时 scripts/trace.mjs
//    按报告里的 time 和带内容哈希的脚本文件名，选归档里最早带该映射的
//    构建，因此同一检出目录之后再构建发布也不影响旧报告的还原；映射文件
//    名取自产物内容哈希，产物逐字节相同的多次构建归档的是同名映射。
// 2. 从要同步出去的 dist/ 里删掉全部 .map，并去掉 js/css 末尾的
//    sourceMappingURL 注释，保证 dist 里既没有映射文件，也没有源码原文
//    （Parcel 的源码原文只嵌在 .map 的 sourcesContent 里）。
//
// npm run dev 不经过这里，开发服务器照旧提供带映射的产物。

import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(projectRoot, 'dist');
const mapsRoot = path.join(projectRoot, 'sourcemaps');
const manifestFile = path.join(mapsRoot, 'manifest.json');
function buildIdAt(date) {
  // 保留毫秒并用文件名安全字符，保证 Linux/macOS/Windows 上都是合法目录名。
  return date.toISOString().replace(/[-:]/g, '').replace(/\./g, '');
}

function runParcel() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(projectRoot, 'node_modules', 'parcel', 'lib', 'bin.js'), 'build'], {
      cwd: projectRoot,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`parcel build 退出码 ${code}`));
      }
    });
  });
}

async function readManifest() {
  try {
    return JSON.parse(await readFile(manifestFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { version: 1, builds: [] };
    }
    throw error;
  }
}

// JS 用行注释，CSS 没有行注释，source map 注解只能是块注释。
const JS_MAP_COMMENT = /\n?\/\/[#@] sourceMappingURL=[^\s'"*]+\s*$/g;
const CSS_MAP_COMMENT = /\n?\/\*[#@] sourceMappingURL=[^*]+\*\/\s*$/g;

async function stripMapReference(file) {
  const original = await readFile(file, 'utf8');
  const stripped = original.replace(JS_MAP_COMMENT, '').replace(CSS_MAP_COMMENT, '');
  if (stripped !== original) {
    await writeFile(file, stripped);
  }
}

async function main() {
  // Parcel 不会清理 dist 里上一次构建遗留的带哈希文件；不主动清空的话，
  // 构建历史不同的两个检出目录会得到内容不同的 dist。sourcemaps 是追加式
  // 归档，不在清理范围内。
  await rm(distDir, { recursive: true, force: true });
  await runParcel();

  const entries = await readdir(distDir);
  const mapFiles = entries.filter((name) => name.endsWith('.map'));
  if (mapFiles.length === 0) {
    throw new Error('dist 里没有找到 source map，构建配置可能被改动');
  }

  const manifest = await readManifest();
  const now = new Date();
  let buildId = buildIdAt(now);
  // 同一毫秒内连跑两次构建时，给构建 ID 追加序号，绝不能覆盖已有归档。
  const existingIds = new Set(manifest.builds.map((build) => build.id));
  for (let suffix = 1; existingIds.has(buildId); suffix += 1) {
    buildId = `${buildIdAt(now)}-${suffix}`;
  }
  const archiveDir = path.join(mapsRoot, buildId);
  await mkdir(archiveDir, { recursive: true });

  const maps = [];
  for (const mapFile of mapFiles) {
    const payload = await readFile(path.join(distDir, mapFile));
    await writeFile(path.join(archiveDir, mapFile), payload);
    maps.push(mapFile);
  }

  manifest.builds.push({ id: buildId, time: now.toISOString(), maps: maps.sort() });
  manifest.builds.sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  await mkdir(mapsRoot, { recursive: true });
  await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

  for (const name of entries) {
    if (name.endsWith('.js') || name.endsWith('.css')) {
      await stripMapReference(path.join(distDir, name));
    }
  }
  for (const mapFile of mapFiles) {
    await rm(path.join(distDir, mapFile));
  }

  process.stdout.write(
    `构建 ${buildId}：归档 ${mapFiles.length} 个 source map 到 sourcemaps/${buildId}/，dist 已不含映射。\n`,
  );
}

main().catch((error) => {
  process.stderr.write(`build: ${error.message}\n`);
  process.exitCode = 1;
});
