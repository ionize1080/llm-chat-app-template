const paths = {
  models: "M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v7H3zM17.5 15v7M14 18.5h7",
  search: "M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Zm5.5-2 5 5",
  key: "M14 4a6 6 0 1 1-3.7 10.7L4 21H1v-3l6.3-6.3A6 6 0 0 1 14 4Zm3 4h.01",
  arrow: "M5 12h14m-5-5 5 5-5 5",
  down: "M12 4v16m-6-6 6 6 6-6",
  close: "m6 6 12 12M18 6 6 18",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm10-3a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  external: "M14 3h7v7M21 3 10 14M10 3H3v18h18v-7",
  shield: "M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6l-9-4Zm-4 10 3 3 5-6",
  globe:
    "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z",
  chevron: "m7 10 5 5 5-5",
  check: "m5 12 4 4L19 6",
  lock: "M6 10h12v11H6zM8 10V7a4 4 0 0 1 8 0v3",
  edit: "m14 5 5 5M4 20l4-1 13-13-4-4L4 15z",
  canvas: "M3 4h18v16H3zM12 4v16",
  copy: "M9 9h12v12H9zM5 16H3V3h13v2",
  plus: "M12 5v14M5 12h14",
  chat: "M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7A8.4 8.4 0 0 1 4 11.5a8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z",
  image:
    "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM3 16l5-5 5 5 4-4 4 4M8 7h.01",
  file: "M14 2H5v20h14V7l-5-5ZM14 2v6h5M8 12h8M8 16h8",
  code: "m8 7-5 5 5 5m8-10 5 5-5 5M14 4l-4 16",
  idea: "M9 18h6M10 22h4M8 14a6 6 0 1 1 8 0c-1 .8-1 2-1 4H9c0-2 0-3.2-1-4Z",
  book: "M12 5v16M3 3c4 0 6 0 9 2 3-2 5-2 9-2v16c-4 0-6 0-9 2-3-2-5-2-9-2V3Z",
  send: "M12 19V5m-6 6 6-6 6 6",
  stop: "M6 6h12v12H6z",
  menu: "M4 6h16M4 12h16M4 18h16",
  theme: "M12 3a9 9 0 1 0 9 9c-5 2-11-4-9-9Z",
  download: "M12 3v12m-5-5 5 5 5-5M5 16v5h14v-5",
  refresh: "M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 14 6M4 12a8 8 0 0 0 14 6",
  user: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21v-3a7 7 0 0 1 14 0v3M19 9l3 3-3 3m-2-3h5",
};
export function icon(name) {
  return `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.chat}"/></svg>`;
}
