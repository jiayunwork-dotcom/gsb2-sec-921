import test from 'node:test';
import assert from 'node:assert/strict';
import { availableCount, findBook, search } from '../src/lib/catalog.js';
import { escapeHtml, formatPeople, formatRating, formatYear } from '../src/lib/format.js';
import { BOOKS } from '../src/data/books.js';

test('空查询返回全部图书', () => {
  assert.equal(search('').length, BOOKS.length);
  assert.equal(search('   ').length, BOOKS.length);
});

test('按书名、作者、译者和标签搜索，多个词须同时命中', () => {
  assert.deepEqual(search('小说').map((b) => b.id), ['bk-001', 'bk-004']);
  assert.deepEqual(search('周克希').map((b) => b.id), ['bk-004']);
  assert.deepEqual(search('小说 童话').map((b) => b.id), ['bk-004']);
  assert.deepEqual(search('不存在的书'), []);
});

test('findBook 找不到时抛错', () => {
  assert.equal(findBook('bk-003').title, '万历十五年');
  assert.throws(() => findBook('bk-999'), /bk-999/);
});

test('可借数量不含已借出的书', () => {
  assert.equal(availableCount(), 3);
});

test('格式化函数', () => {
  assert.equal(formatPeople(BOOKS[1]), '法布尔 著，王光 译');
  assert.equal(formatYear(1960), '1960 年');
  assert.throws(() => formatYear(0), RangeError);
  assert.equal(formatRating(4), '★★★★☆');
  assert.throws(() => formatRating(6), RangeError);
  assert.equal(escapeHtml('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
});
