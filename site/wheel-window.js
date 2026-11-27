'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PW = Object.assign(root.PW || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function wheelWindow(items, selectedId, limit) {
    const size = Math.max(1, Number(limit) || 6);
    const selected = items.findIndex((item) => item.id === selectedId);
    if (!items.length) return { visible: [], selectedIndex: -1 };
    const start = selected < 0 ? 0 : Math.max(0, Math.min(
      selected - Math.floor(size / 2), items.length - size));
    return { visible: items.slice(start, start + size), selectedIndex: selected < 0 ? -1 : selected - start };
  }
  return { wheelWindow };
});
