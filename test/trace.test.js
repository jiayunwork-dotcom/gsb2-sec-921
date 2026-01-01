import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SourceMapGenerator } from 'source-map';
import { parseReports, parseStack, scriptName, traceReports } from '../scripts/trace.mjs';

test('解析 Chrome 和 Firefox 两种栈格式', () => {
  const frames = parseStack([
    'Error: boom',
    '    at findBook (https://books.example/app.1234.js:1:250)',
    '    at https://books.example/app.1234.js:1:90',
    'renderReviews@https://books.example/reviews.abcd.js:1:77',
  ].join('\n'));
  assert.deepEqual(frames, [
    { fn: 'findBook', url: 'https://books.example/app.1234.js', line: 1, column: 250 },
    { fn: null, url: 'https://books.example/app.1234.js', line: 1, column: 90 },
    { fn: 'renderReviews', url: 'https://books.example/reviews.abcd.js', line: 1, column: 77 },
  ]);
});

test('脚本名去掉查询串和片段', () => {
  assert.equal(scriptName('https://books.example/a/app.1234.js?x=1#y'), 'app.1234.js');
});

test('按构建目录里的映射还原帧位置', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'trace-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const map = new SourceMapGenerator({ file: 'app.js' });
  map.addMapping({ generated: { line: 1, column: 9 }, original: { line: 7, column: 4 }, source: 'src/lib/x.js', name: 'boom' });
  await writeFile(path.join(dir, 'app.js'), 'function a(){throw 1}\n//# sourceMappingURL=app.js.map\n');
  await writeFile(path.join(dir, 'app.js.map'), map.toString());
  const reports = parseReports(JSON.stringify({ message: 'm', stack: '    at a (https://h/app.js:1:10)' }) + '\n');
  const [result] = await traceReports(reports, { distDir: dir });
  assert.deepEqual(result.frames[0], { fn: 'boom', source: 'src/lib/x.js', line: 7, column: 5, resolved: true });
});

test('没有映射的帧标为 unresolved', async () => {
  const [result] = await traceReports([{ message: 'm', stack: '    at https://h/missing.js:1:1' }], {
    distDir: path.join(tmpdir(), 'no-such-dist'),
  });
  assert.equal(result.frames[0].resolved, false);
});
