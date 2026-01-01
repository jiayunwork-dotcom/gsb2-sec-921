import { BOOKS } from '../data/books.js';

// 书目查询：列表页的搜索框和详情页都走这里。
// 搜索不区分大小写，书名、作者、译者、标签任一命中即可。

function normalize(text) {
  return String(text).trim().toLowerCase();
}

function haystack(book) {
  return [book.title, ...book.authors, ...(book.translators || []), ...book.tags].map(normalize);
}

export function search(query, books = BOOKS) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return books.slice();
  }
  return books.filter((book) => {
    const fields = haystack(book);
    return words.every((word) => fields.some((field) => field.includes(word)));
  });
}

export function findBook(id, books = BOOKS) {
  const book = books.find((candidate) => candidate.id === id);
  if (!book) {
    // 详情页的链接只来自列表页；找不到通常是旧书签或手抄链接。
    throw new Error(`没有编号为 ${id} 的图书`);
  }
  return book;
}

export function availableCount(books = BOOKS) {
  return books.filter((book) => !book.onLoan).length;
}
