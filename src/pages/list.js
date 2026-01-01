import { installReporter } from '../lib/report.js';
import { availableCount, search } from '../lib/catalog.js';
import { escapeHtml, formatPeople, formatYear } from '../lib/format.js';

installReporter();

const form = document.getElementById('search');
const input = document.getElementById('query');
const list = document.getElementById('books');
const summary = document.getElementById('summary');

function renderBook(book) {
  const tags = book.tags.map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('');
  const loan = book.onLoan ? '<span class="on-loan">已借出</span>' : '可借';
  return `<li>
    <a href="./book.html?id=${encodeURIComponent(book.id)}">${escapeHtml(book.title)}</a>
    <div>${escapeHtml(formatPeople(book))} · ${formatYear(book.year)} · ${loan}</div>
    <div>${tags}</div>
  </li>`;
}

function render(query) {
  const books = search(query);
  list.innerHTML = books.map(renderBook).join('');
  summary.textContent = query
    ? `找到 ${books.length} 本`
    : `共 ${books.length} 本，${availableCount()} 本可借`;
}

const initial = new URLSearchParams(location.search).get('q') || '';
input.value = initial;
render(initial);

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const query = input.value;
  history.replaceState(null, '', query ? `?q=${encodeURIComponent(query)}` : location.pathname);
  render(query);
});
