import { icon } from './icons.js';

export function normalizeText(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/đ/g, 'd').trim();
}

export function makeTag(text, color = 'gray') {
  const span = document.createElement('span');
  span.className = `tag ${color}`;
  span.textContent = text;
  return span;
}

export function makeButton(text, className, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  btn.addEventListener('click', onClick);
  return btn;
}

export function createPanel({ title, actions = [] }) {
  const card = document.createElement('section');
  card.className = 'panel-card';

  const head = document.createElement('div');
  head.className = 'panel-head';
  const h2 = document.createElement('h2');
  h2.textContent = title;
  head.appendChild(h2);

  if (actions.length > 0) {
    const act = document.createElement('div');
    act.className = 'inline-actions';
    act.append(...actions);
    head.appendChild(act);
  }

  const body = document.createElement('div');
  body.className = 'panel-body';
  card.append(head, body);
  return { card, body };
}

const compare = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
function recordText(cell) {
  if (!(cell instanceof Node)) return String(cell ?? '');
  if (cell.matches?.('button, details, select, .inline-actions')) return '';
  const copy = cell.cloneNode(true);
  copy.querySelectorAll?.('button:not(.deal-link), details, select, [aria-hidden=true]').forEach(node => node.remove());
  return Array.from(copy.childNodes, node => node.textContent.trim()).join(' ').trim();
}

export function createTable(headers, rows, emptyText = 'Chưa có dữ liệu.', { search = true, pageSize = 10 } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'data-table';
  const scroll = document.createElement('div');
  scroll.className = 'table-wrap';
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  const body = table.createTBody();
  const records = rows.map(cells => {
    const fields = cells.map(recordText);
    return { cells, fields, text: normalizeText(fields.join(' ')) };
  });
  let page = 0;
  let column = -1;
  let direction = 1;
  const input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Tìm trong danh sách…';
  input.setAttribute('aria-label', 'Tìm trong danh sách theo ' + headers[0]);
  if (search && records.length > 0) {
    const field = document.createElement('label');
    field.className = 'table-search';
    field.append(icon('search', 16), input);
    wrap.append(field);
    input.addEventListener('input', () => { page = 0; render(); });
  }

  headers.forEach((label, index) => {
    const th = document.createElement('th');
    th.scope = 'col';
    head.append(th);
    if (records.length < 2 || !records.some(record => record.fields[index])) {
      th.textContent = label;
      return;
    }
    const order = makeButton(label, 'table-order', () => {
      direction = column === index ? -direction : 1;
      column = index;
      for (const cell of head.cells) {
        cell.removeAttribute('aria-sort');
        cell.querySelector('svg')?.replaceWith(icon('sort', 13));
      }
      th.setAttribute('aria-sort', direction === 1 ? 'ascending' : 'descending');
      order.querySelector('svg').replaceWith(icon(direction === 1 ? 'up' : 'down', 14));
      page = 0;
      render();
    });
    order.append(icon('sort', 13));
    th.append(order);
  });
  const footer = document.createElement('div');
  footer.className = 'table-pager';
  const count = document.createElement('span');
  count.setAttribute('aria-live', 'polite');
  const prev = makeButton('', 'icon-btn', () => { page--; render(); });
  const next = makeButton('', 'icon-btn', () => { page++; render(); });
  prev.setAttribute('aria-label', 'Trang trước');
  next.setAttribute('aria-label', 'Trang sau');
  prev.append(icon('back'));
  next.append(icon('next'));
  footer.append(count, prev, next);
  scroll.append(table);
  wrap.append(scroll, footer);

  function render() {
    const tokens = normalizeText(input.value).split(/\s+/);
    const matches = records.filter(record => tokens.every(word => record.text.includes(word)));
    if (column !== -1) matches.sort((a, b) => {
      const left = a.fields[column];
      const right = b.fields[column];
      if (left.startsWith('$') && right.startsWith('$')) {
        return direction * (Number(left.slice(1).replaceAll(',', '')) - Number(right.slice(1).replaceAll(',', '')));
      }
      const datePattern = /^(\d{2})\/(\d{2})\/(\d{4})/;
      return direction * compare.compare(left.replace(datePattern, '$3-$2-$1'), right.replace(datePattern, '$3-$2-$1'));
    });
    body.replaceChildren();
    const start = page * pageSize;
    const end = Math.min(start + pageSize, matches.length);
    for (const { cells } of matches.slice(start, end)) {
      const tr = body.insertRow();
      cells.forEach((value, index) => {
        const td = tr.insertCell();
        td.dataset.label = headers[index];
        if (value instanceof Node) td.append(value);
        else td.textContent = value ?? '—';
      });
    }
    if (!matches.length) {
      const td = body.insertRow().insertCell();
      td.colSpan = headers.length;
      td.className = 'table-empty';
      td.append(icon('inbox', 26), records.length ? 'Không có kết quả phù hợp.' : emptyText);
    }
    count.textContent = matches.length ? (start + 1) + '–' + end + ' / ' + matches.length : '0 kết quả';
    prev.disabled = !page;
    next.disabled = end >= matches.length;
    prev.hidden = next.hidden = matches.length <= pageSize;
    footer.hidden = records.length <= pageSize && !input.value;
  }
  render();
  return wrap;
}
