'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { wheelWindow } = require('./wheel-window');

const items = Array.from({ length: 10 }, (_, index) => ({ id: String(index) }));

test('wheel keeps the selected item visible after rotating past the first page', () => {
  const result = wheelWindow(items, '9');
  assert.deepEqual(result.visible.map((item) => item.id), ['4', '5', '6', '7', '8', '9']);
  assert.equal(result.selectedIndex, 5);
});

test('wheel centers the selection without exceeding the item count', () => {
  assert.deepEqual(wheelWindow(items, '2').visible.map((item) => item.id), ['0', '1', '2', '3', '4', '5']);
  assert.deepEqual(wheelWindow(items.slice(0, 3), '1').visible, items.slice(0, 3));
});

test('wheel handles an empty catalog and an unknown selection', () => {
  assert.deepEqual(wheelWindow([], null), { visible: [], selectedIndex: -1 });
  assert.equal(wheelWindow(items, 'missing').selectedIndex, -1);
});
