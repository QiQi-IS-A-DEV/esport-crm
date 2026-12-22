// All icons use the same 24-unit grid and inherit the foreground colour.
const paths = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  team: 'M12 2 3 6v5c0 5 5 9 9 11 4-2 9-6 9-11V6zM8 11l4-3 4 3m-4-3v8',
  users: 'M2 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2M5 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M17 3.4a4 4 0 0 1 0 7.2m1 3.8a5 5 0 0 1 4 4.9V21',
  player: 'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21a8 7 0 0 1 16 0',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M7 3v4m10-4v4M3 10h18M8 15h2m4 0h2',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h4',
  plus: 'M12 5v14M5 12h14',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  check: 'm4 13 5 5L20 6',
  shield: 'M12 2 4 5v6c0 6 5 9 8 11 3-2 8-5 8-11V5zM8.5 12l2.5 2.5 5-5',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  edit: 'm15 5 4 4M4 16 17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1z',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
  filter: 'M3 4h18l-7 8v6l-4 2v-8z',
  close: 'm6 6 12 12M6 18 18 6',
  flag: 'M5 22V4q3-3 7 0t8 0v10q-4 3-8 0t-7 0',
  history: 'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3 2',
  building: 'M3 21h18M5 21V3h10v18m0-13h4v13M9 7h2m-2 4h2m-2 4h2',
  briefcase: 'M4 7h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V9q0-2 2-2M8 7V4q0-1 1-1h6q1 0 1 1v3M2 12q10 4 20 0m-10 1v3',
  chart: 'M3 3v18h18M8 16v-6m5 6V5m5 11v-4',
  kanban: 'M3 4h18v16H3zM8 8v7m4-7v4m4-4v9',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5',
  mail: 'M4 4h16q2 0 2 2v12q0 2-2 2H4q-2 0-2-2V6q0-2 2-2M3 6l9 7 9-7',
  phone: 'M4 3h4l2 5-3 2c1 3 4 6 7 7l2-3 5 2v4q0 2-3 1C10 20 4 14 3 6q-1-3 1-3',
  coins: 'M14 9a6 6 0 1 1-12 0 6 6 0 1 1 12 0M8 7v4m9-3a7 7 0 1 1-9 10m8-5v4',
  trophy: 'M6 3h12v6a6 6 0 1 1-12 0zM6 5H2q0 7 5 7m11-7h4q0 7-5 7m-5 3v5m-4 1h8',
  gamepad: 'M8 5h8q4 0 5 6l1 6q0 4-4 1l-3-3H9l-3 3q-4 3-4-1l1-6q1-6 5-6M6 10h4M8 8v4m7-1h.2M18 9h.2',
  download: 'M12 3v12l-5-5m5 5 5-5M4 16v5h16v-5',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  bell: 'M4 17c3-4 1-6 2-10a6 6 0 0 1 12 0c1 4-1 6 2 10zM10 20q2 3 4 0',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M7 10V7a5 5 0 0 1 10 0v3m-5 5v2',
  eye: 'M2 12q10-15 20 0-10 15-20 0M9 12a3 3 0 1 1 6 0 3 3 0 1 1-6 0',
  hide: 'M3 3l18 18M10 5q7-1 12 7l-3 4M6 7l-4 5q6 9 15 6M10 10a3 3 0 0 0 4 4',
  menu: 'M3 5h18M3 12h18M3 19h18',
  logout: 'M10 3H4v18h6M9 12h13l-5-5m5 5-5 5',
  external: 'M10 5H4v15h15v-6M10 14 21 3h-7m7 0v7',
  back: 'm15 6-6 6 6 6', next: 'm9 6 6 6-6 6',
  sort: 'm7 4-4 4m4-4 4 4M7 4v16m10 0-4-4m4 4 4-4M17 4v16',
  up: 'm6 13 6-6 6 6', down: 'm6 10 6 6 6-6',
  refresh: 'M3 12a9 9 0 0 1 16-5l2 2V4m0 5h-5m5 3a9 9 0 0 1-16 5l-2-2v5m0-5h5',
  inbox: 'M2 14 6 4h12l4 10v6H2zM2 14h6l2 3h4l2-3h6',
};

export function icon(name, size = 18) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const path = document.createElementNS(ns, 'path');
  const attrs = { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true,
    fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', class: 'icon' };
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value);
  path.setAttribute('d', paths[name] || paths.grid);
  svg.append(path);
  return svg;
}
