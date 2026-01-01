// 展示用的格式化函数，列表页和详情页共用。

export function formatPeople(book) {
  const authors = book.authors.join('、');
  if (!book.translators || book.translators.length === 0) {
    return authors;
  }
  return `${authors} 著，${book.translators.join('、')} 译`;
}

export function formatYear(year) {
  if (!Number.isInteger(year) || year <= 0) {
    throw new RangeError(`出版年份不合法：${year}`);
  }
  return `${year} 年`;
}

export function formatRating(rating) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new RangeError(`评分只能是 1 到 5 的整数：${rating}`);
  }
  return '★'.repeat(rating) + '☆'.repeat(5 - rating);
}

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
