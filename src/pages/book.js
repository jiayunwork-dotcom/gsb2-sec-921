import { installReporter } from '../lib/report.js';
import { findBook } from '../lib/catalog.js';
import { escapeHtml, formatPeople, formatYear } from '../lib/format.js';

installReporter();

const params = new URLSearchParams(location.search);
const book = findBook(params.get('id'));

document.title = `${book.title} - 社区图书角`;
document.getElementById('book').innerHTML = `
  <h1>${escapeHtml(book.title)}</h1>
  <p>${escapeHtml(formatPeople(book))}</p>
  <p>${formatYear(book.year)}出版 · ${book.onLoan ? '已借出' : '可借'}</p>
`;

// 书评区按需加载：大多数访客只看基本信息。
async function showReviews() {
  const { renderReviews } = await import('./reviews.js');
  const section = document.getElementById('reviews');
  renderReviews(book, document.getElementById('review-list'), location.hash);
  section.hidden = false;
}

document.getElementById('show-reviews').addEventListener('click', () => {
  showReviews();
});

if (location.hash.startsWith('#review-')) {
  showReviews();
}
