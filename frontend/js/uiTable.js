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

export function createTable(headers, rows, emptyText = 'Chưa có dữ liệu.') {
  const wrap = document.createElement('div');
  wrap.className = 'table-wrap';
  const table = document.createElement('table');

  const thead = document.createElement('thead');
  const htr = document.createElement('tr');
  headers.forEach((h) => {
    const th = document.createElement('th');
    th.textContent = h;
    htr.appendChild(th);
  });
  thead.appendChild(htr);

  const tbody = document.createElement('tbody');
  if (rows.length === 0) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = headers.length;
    td.textContent = emptyText;
    tr.appendChild(td);
    tbody.appendChild(tr);
  } else {
    rows.forEach((cells) => {
      const tr = document.createElement('tr');
      cells.forEach((cell) => {
        const td = document.createElement('td');
        if (cell instanceof Node) td.appendChild(cell);
        else td.textContent = cell ?? '—';
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }

  table.append(thead, tbody);
  wrap.appendChild(table);
  return wrap;
}
