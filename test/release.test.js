import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SourceMapConsumer } from 'source-map';
import { selectBuildId, traceReports } from '../scripts/trace.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve(output) : reject(new Error(`${command} 退出码 ${code}:\n${output}`))));
  });
}

async function makeCheckout(parent, name) {
  const dir = path.join(parent, name);
  await mkdir(dir);
  await cp(projectRoot, dir, {
    recursive: true,
    filter: (entry) => !/(?:^|\/)(?:node_modules|dist|\.parcel-cache|sourcemaps)$/.test(entry),
  });
  // 共享同一份已安装依赖，避免测试里再跑 npm install。
  await cp(path.join(projectRoot, 'node_modules'), path.join(dir, 'node_modules'), {
    recursive: true,
    verbatimSymlinks: true,
  });
  return dir;
}

async function latestBuildDir(mapsDir) {
  const manifest = JSON.parse(await readFile(path.join(mapsDir, 'manifest.json'), 'utf8'));
  return path.join(mapsDir, manifest.builds[manifest.builds.length - 1].id);
}

async function findGeneratedColumn(mapsDir, mapPrefix, source, line) {
  const buildDir = await latestBuildDir(mapsDir);
  const mapName = (await readdir(buildDir)).find((name) => name.startsWith(mapPrefix) && name.endsWith('.map'));
  assert.ok(mapName, `归档里找不到以 ${mapPrefix} 开头的映射`);
  const consumer = await new SourceMapConsumer(JSON.parse(await readFile(path.join(buildDir, mapName), 'utf8')));
  try {
    return { mapName, column: consumer.allGeneratedPositionsFor({ source, line })[0].column + 1 };
  } finally {
    consumer.destroy();
  }
}

test('发布产物不含 source map、映射注释和源码原文', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'release-hygiene-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = await makeCheckout(root, 'jenkins-book-corner-release-42');

  await run(process.execPath, ['scripts/build.mjs'], checkout);

  const distFiles = await readdir(path.join(checkout, 'dist'));
  assert.ok(distFiles.length > 0, 'dist 应当有产物');
  assert.deepEqual(distFiles.filter((name) => name.endsWith('.map')), []);
  assert.ok(!distFiles.some((name) => name.includes('jenkins-book-corner-release-42')), '文件名不能含检出目录名');

  for (const name of distFiles) {
    const content = await readFile(path.join(checkout, 'dist', name), 'utf8');
    assert.ok(!content.includes('sourceMappingURL'), `${name} 不能带 sourceMappingURL 注释`);
    assert.ok(!content.includes('sourcesContent'), `${name} 不能内嵌 source map`);
  }
  const jsBundle = distFiles.find((name) => name.startsWith('list.') && name.endsWith('.js'));
  const code = await readFile(path.join(checkout, 'dist', jsBundle), 'utf8');
  assert.ok(!code.includes('书目查询'), '压缩后的产物不能出现 src 里的注释原文');
  assert.ok(!code.includes('normalize(text)'), '压缩后的产物不能出现未压缩源码片段');

  const archived = await readdir(path.join(checkout, 'sourcemaps'));
  assert.ok(archived.some((name) => name.endsWith('Z')), 'sourcemaps 下应有按构建 ID 归档的目录');
  const mapCount = (await Promise.all(
    archived.filter((name) => name.endsWith('Z')).map((name) => readdir(path.join(checkout, 'sourcemaps', name))),
  )).flat().length;
  assert.equal(mapCount, distFiles.filter((name) => name.endsWith('.js') || name.endsWith('.css')).length);
});

test('同一份源码在不同检出目录构建出的 dist 逐字节相同', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'release-repro-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkoutA = await makeCheckout(root, 'jenkins-book-corner-release-42');
  const checkoutB = await makeCheckout(root, 'other-checkout-name-7');

  await run(process.execPath, ['scripts/build.mjs'], checkoutA);
  await run(process.execPath, ['scripts/build.mjs'], checkoutB);

  const listA = await readdir(path.join(checkoutA, 'dist'));
  const listB = await readdir(path.join(checkoutB, 'dist'));
  assert.deepEqual(listA.sort(), listB.sort());
  for (const name of listA) {
    const a = await readFile(path.join(checkoutA, 'dist', name));
    const b = await readFile(path.join(checkoutB, 'dist', name));
    assert.ok(a.equals(b), `${name} 在两个检出目录里必须逐字节相同`);
  }

  // 同一检出目录清空缓存再构建一次，结果仍须一致。
  await rm(path.join(checkoutA, '.parcel-cache'), { recursive: true, force: true });
  await rm(path.join(checkoutA, 'dist'), { recursive: true, force: true });
  await run(process.execPath, ['scripts/build.mjs'], checkoutA);
  for (const name of listB) {
    const a = await readFile(path.join(checkoutA, 'dist', name));
    const b = await readFile(path.join(checkoutB, 'dist', name));
    assert.ok(a.equals(b), `${name} 重建后仍须逐字节相同`);
  }
});

test('只改注释或空行时产物文件名和内容都不变', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'release-comments-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = await makeCheckout(root, 'jenkins-book-corner-release-42');

  await run(process.execPath, ['scripts/build.mjs'], checkout);
  const before = new Map();
  for (const name of await readdir(path.join(checkout, 'dist'))) {
    before.set(name, await readFile(path.join(checkout, 'dist', name)));
  }

  const catalogPath = path.join(checkout, 'src', 'lib', 'catalog.js');
  const original = await readFile(catalogPath, 'utf8');
  await writeFile(catalogPath, `// 临时排查注释一\n// 临时排查注释二\n\n${original}`);
  await run(process.execPath, ['scripts/build.mjs'], checkout);

  const afterNames = (await readdir(path.join(checkout, 'dist'))).sort();
  assert.deepEqual(afterNames, [...before.keys()].sort(), '文件名（含哈希）必须保持不变');
  for (const name of afterNames) {
    assert.ok((await readFile(path.join(checkout, 'dist', name))).equals(before.get(name)), `${name} 内容必须保持不变`);
  }
});

test('trace 按报告所属构建还原，后续构建不影响旧报告，懒加载脚本也一样', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'release-trace-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = await makeCheckout(root, 'jenkins-book-corner-release-42');
  const mapsDir = path.join(checkout, 'sourcemaps');

  // 构建 1：原始源码。
  await run(process.execPath, ['scripts/build.mjs'], checkout);
  const bookMap1 = await findGeneratedColumn(mapsDir, 'book.', 'src/lib/catalog.js', 29);
  const reviewsMap1 = await findGeneratedColumn(mapsDir, 'reviews.', 'src/pages/reviews.js', 12);
  const bookBundle1 = bookMap1.mapName.replace(/\.map$/, '');
  const reviewsBundle1 = reviewsMap1.mapName.replace(/\.map$/, '');
  const reportTime1 = '2026-12-11T17:00:00.000Z';
  const oldReports = [
    {
      page: '/book.html?id=bk-999',
      time: reportTime1,
      message: '没有编号为 bk-999 的图书',
      stack: `Error: x\n    at findBook (https://books.example/${bookBundle1}:1:${bookMap1.column})`,
    },
    {
      page: '/book.html?id=bk-001#review-9',
      time: reportTime1,
      message: '书评编号超出范围',
      stack: `RangeError: x\n    at highlightIndex (https://books.example/${reviewsBundle1}:1:${reviewsMap1.column})`,
    },
  ];

  // 构建 2：只加两行注释，产物哈希不变，但 source map 里的行号整体下移。
  const catalogPath = path.join(checkout, 'src', 'lib', 'catalog.js');
  const originalCatalog = await readFile(catalogPath, 'utf8');
  await writeFile(catalogPath, `// 临时排查注释一\n// 临时排查注释二\n${originalCatalog}`);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await run(process.execPath, ['scripts/build.mjs'], checkout);

  // 构建 3：真正改代码（改动会进入压缩产物），文件名哈希改变。
  await writeFile(catalogPath, originalCatalog.replace('没有编号为', '查无此编号：'));
  await new Promise((resolve) => setTimeout(resolve, 1100));
  await run(process.execPath, ['scripts/build.mjs'], checkout);
  const distNames = await readdir(path.join(checkout, 'dist'));
  const newBookName = distNames.find((name) => name.endsWith('.js') && name.startsWith('book.') && name !== bookBundle1);
  assert.ok(newBookName, '改了代码之后 book 脚本的哈希应当变化');
  const newMap = await findGeneratedColumn(mapsDir, `${newBookName}.map`, 'src/lib/catalog.js', 29);
  const newReports = [
    {
      page: '/book.html?id=bk-999',
      time: '2026-12-11T17:05:00.000Z',
      message: '查无此编号：bk-999 的图书',
      stack: `Error: y\n    at findBook (https://books.example/${newBookName}:1:${newMap.column})`,
    },
  ];

  const results = await traceReports([...oldReports, ...newReports], {
    distDir: path.join(checkout, 'dist'),
    mapsDir,
  });
  assert.equal(results[0].frames[0].source, 'src/lib/catalog.js');
  assert.equal(results[0].frames[0].line, 29, '旧报告必须还原到构建 1 时的第 29 行，而不是注释下移后的 31 行');
  assert.equal(results[0].frames[0].resolved, true);
  assert.equal(results[1].frames[0].source, 'src/pages/reviews.js');
  assert.equal(results[1].frames[0].line, 12, '懒加载脚本里的错误同样要还原');
  assert.equal(results[2].frames[0].source, 'src/lib/catalog.js');
  assert.equal(results[2].frames[0].line, 29);
  assert.equal(results[2].frames[0].resolved, true);
});

test('selectBuildId 选最早带该映射的构建，且不选报告之后的构建', () => {
  const builds = [
    { id: 'b1', time: '2026-12-11T16:00:00.000Z', maps: ['old.js.map'] },
    { id: 'b2', time: '2026-12-11T17:00:00.000Z', maps: ['old.js.map'] },
    { id: 'b3', time: '2026-12-11T18:00:00.000Z', maps: ['new.js.map'] },
  ];
  assert.equal(selectBuildId(builds, '2026-12-11T19:00:00.000Z', 'old.js.map'), 'b1');
  assert.equal(selectBuildId(builds, '2026-12-11T19:00:00.000Z', 'new.js.map'), 'b3');
  assert.equal(selectBuildId(builds, '2026-12-11T16:30:00.000Z', 'old.js.map'), 'b1');
  assert.equal(selectBuildId(builds, '2026-12-11T15:00:00.000Z', 'old.js.map'), 'b1');
  assert.equal(selectBuildId(builds, null, 'old.js.map'), 'b1');
  assert.equal(selectBuildId([], '2026-12-11T19:00:00.000Z', 'old.js.map'), null);
});

test('归档缺失时退回 dist 里脚本自带的映射', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'release-fallback-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = await makeCheckout(root, 'jenkins-book-corner-release-42');
  await run(process.execPath, ['scripts/build.mjs'], checkout);
  // 模拟旧流程：把一份映射连同 sourceMappingURL 注释放回 dist。
  const buildDir = await latestBuildDir(path.join(checkout, 'sourcemaps'));
  const mapName = (await readdir(buildDir)).find((name) => name.startsWith('book.') && name.endsWith('.map'));
  const archivedMap = await readFile(path.join(buildDir, mapName));
  const jsName = mapName.replace(/\.map$/, '');
  const column = (await findGeneratedColumn(path.join(checkout, 'sourcemaps'), 'book.', 'src/lib/catalog.js', 29)).column;
  await rm(path.join(checkout, 'sourcemaps'), { recursive: true, force: true });
  const jsPath = path.join(checkout, 'dist', jsName);
  await writeFile(jsPath, `${await readFile(jsPath, 'utf8')}\n//# sourceMappingURL=${mapName}\n`);
  await writeFile(path.join(checkout, 'dist', mapName), archivedMap);

  const [result] = await traceReports(
    [{ message: 'm', time: '2026-12-11T17:00:00.000Z', stack: `    at findBook (https://h/${jsName}:1:${column})` }],
    { distDir: path.join(checkout, 'dist'), mapsDir: path.join(checkout, 'sourcemaps') },
  );
  assert.equal(result.frames[0].resolved, true);
  assert.equal(result.frames[0].source, 'src/lib/catalog.js');
});
