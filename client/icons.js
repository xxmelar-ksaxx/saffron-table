const paths = {
  bloom:
    '<path d="M12 21c.5-4 .3-7-1-9"/><path d="M11 13C6 13 3.5 9.5 3 5c5 .2 8.5 3.5 8 8Zm0 0C10 8 11 4 14 1c2.5 4.5 1.5 9-3 12Zm.5 0C13 8.5 16.5 5.8 21 6c-.6 4.5-4.5 7.5-9.5 7Z"/><path d="M12 19c-3.5-.3-6-2-7-4.5 4 .2 6.5 2 7 4.5Zm0 1c1.5-3 3.5-4.5 6.5-5.5"/>',
  bag: '<path d="M4 8h16l1 13H3L4 8Z"/><path d="M8 9V7a4 4 0 0 1 8 0v2"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  send: '<path d="m4 11 15-7-5.5 16-2.5-7-7-2Z"/><path d="m11 13 8-9"/>',
  menu: '<path d="M4 3v5c0 2 1 3 3 3s3-1 3-3V3M7 3v18m9 0v-7h4V3c-3 1-4 5-4 11"/>',
  history: '<path d="M3.5 9a9 9 0 1 1-.3 5M3 4v5h5"/><path d="M12 7v5l3 2"/>',
  chat: '<path d="M21 11c0 5-4.4 8.5-9.2 8.5-1.6 0-3.1-.3-4.4-.8L3 20l1.3-4.2A8.4 8.4 0 0 1 3 11a9 9 0 0 1 18 0Z"/><path d="M8 11h.1m3.9 0h.1m3.9 0h.1" stroke-width="2.8"/>',
  plus: '<path d="M12 5v14m-7-7h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="m6 6 12 12m0-12L6 18"/>',
  leaf: '<path d="M20.5 3C12 3 4 5 4 12c0 4 2.5 6 6 6 7 0 9.7-7.5 10.5-15Z"/><path d="M3 21c2-5 6-9 12-12"/>',
  expand: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  reset: '<path d="M12 4a8 8 0 1 1-7.6 10M4 4v6h6"/>',
  memory:
    '<path d="M5 4h12a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V4Zm0 12h14M9 8h6m-6 3h4"/>',
  admin: '<path d="M4 19h16M7 15V9m5 6V5m5 10v-4"/>',
  logout: '<path d="M9 4H5v16h4m-1-8h12m-4-4 4 4-4 4"/>',
  receipt:
    '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3Z"/><path d="M9 8h6m-6 4h6"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16v4Zm9-13 4 4"/>',
};
export function icon(name, size = 20) {
  return (
    '<svg aria-hidden="true" focusable="false" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">' +
    (paths[name] || '') +
    '</svg>'
  );
}
