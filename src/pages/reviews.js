import { escapeHtml, formatRating } from '../lib/format.js';

// 书评区。链接里的 #review-N 用来从读书会的分享里直接定位到第 N 条书评（从 1 数）。

function highlightIndex(hash, count) {
  const match = /^#review-(\d+)$/.exec(hash || '');
  if (!match) {
    return -1;
  }
  const index = Number(match[1]) - 1;
  if (index < 0 || index >= count) {
    throw new RangeError(`书评编号超出范围：${match[1]}（共 ${count} 条）`);
  }
  return index;
}

export function renderReviews(book, listElement, hash) {
  const highlighted = highlightIndex(hash, book.reviews.length);
  if (book.reviews.length === 0) {
    listElement.innerHTML = '<li>还没有书评。</li>';
    return;
  }
  listElement.innerHTML = book.reviews
    .map((review, index) => {
      const cls = index === highlighted ? ' class="highlight"' : '';
      return `<li id="review-${index + 1}"${cls}>
        <span>${formatRating(review.rating)}</span>
        <strong>${escapeHtml(review.by)}</strong>
        <p>${escapeHtml(review.text)}</p>
      </li>`;
    })
    .join('');
}
