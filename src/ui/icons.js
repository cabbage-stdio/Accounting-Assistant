// Small, single-stroke symbols share the weight and colour of their labels.
const symbols = {
  calendar: 'M4 5h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V6q0-1 1-1M7 3v4m10-4v4M3 10h18M7 14h2m3 0h2m-7 3h2',
  list: 'M9 5h12M9 12h12M9 19h12M3 5h1M3 12h1M3 19h1',
  stats: 'M3 20v-6h3v6H3ZM10.5 20V4h3v16h-3ZM18 20V9h3v11h-3Z',
  wallet: 'M4 5h16q2 0 2 2v11q0 2-2 2H4q-2 0-2-2V7q0-2 2-2ZM2 10h20M6 16h4',
  check: 'M21.5 12A9.5 9.5 0 1 1 2.5 12a9.5 9.5 0 1 1 19 0ZM8 12l3 3 5-6',
  arrowLeft: 'm14.5 5-7 7 7 7',
  arrowRight: 'm9.5 5 7 7-7 7',
  down: 'm5 9 7 7 7-7',
  menu: 'M3 6h18M3 12h18M3 18h18',
  add: 'M5 12h14M12 5v14',
  edit: 'M4 16 16.5 3.5a2.1 2.1 0 0 1 3 0l1 1a2.1 2.1 0 0 1 0 3L8 20l-5 1 1-5ZM14 6l4 4',
  trash: 'M3 6h18M9 6V3h6v3M5.5 6l1 13a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7',
  circleAdd: 'M21.5 12A9.5 9.5 0 1 1 2.5 12a9.5 9.5 0 1 1 19 0ZM12 7.5v9M7.5 12h9',
  close: 'M5 5l14 14M19 5 5 19',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Zm-2 5.5 5 5',
  download: 'M12 3v12m-5-5 5 5 5-5M3 14v5q0 2 2 2h14q2 0 2-2v-5',
  bar: 'M4 20v-8m5 8V4m5 16V9m5 11V6',
  line: 'M2 17c4-1 6-12 10-7s6-1 10-5',
  gear: 'M10 2.5h4l.8 2.5 2 .9 2.4-1.1 2 3.4-1.9 2.1v3.4l1.9 2.1-2 3.4-2.4-1.1-2 .9-.8 2.5h-4L9.2 19l-2-.9-2.4 1.1-2-3.4 1.9-2.1v-3.4L2.8 8.2l2-3.4 2.4 1.1 2-.9zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  hide: 'm3 3 18 18M9 5.5c6-2 11 2 13 6.5-.7 1.8-1.7 3.1-3 4M5.4 7.2A16 16 0 0 0 2 12c2 5 8 9 15 5.5M10 10a3 3 0 0 0 4 4',
  show: 'M2 12C7 2 17 2 22 12 17 22 7 22 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  吃饭: 'M3.5 3v6a3.5 3.5 0 0 0 7 0V3M7 3v18M19 21V3c-4 .5-4.5 6-4.5 10H19',
  网购: 'M4.5 7h15L21 21H3L4.5 7ZM8.5 9V6a3.5 3.5 0 0 1 7 0v3',
  交通: 'M5 7q0-4 4-4h6q4 0 4 4v7q0 4-4 4H9q-4 0-4-4ZM5 11h14M9 7h6M8 14.5h1m6 0h1M8 18l-3 3m11-3 3 3',
  学习: 'M12 6Q8 3 2 4v15q6-1 10 2 4-3 10-2V4q-6-1-10 2v15',
  娱乐: 'M8 6h8q4-1 5 5l1 5q0 5-4 2l-3-3H9l-3 3q-4 3-4-2l1-5q1-6 5-5ZM6 10.5h4M8 8.5v4M16 11.5h.3M18 9.5h.3',
  收入: 'M12 3v13m-5-5 5 5 5-5M4 20h16',
  其他: 'M4 12h.5m7.25 0h.5m7.25 0h.5',
  category: 'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 4h7v6h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  empty: 'M4 4h16v16l-4-2-4 2-4-2-4 2ZM8 9h8m-8 4h5',
}
function icon(name, size = 19) {
  const path = Object.hasOwn(symbols, name) ? symbols[name] : symbols.category
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name === '其他' ? 3 : 1.65}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`
}
