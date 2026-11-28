import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog, days, slots, publicMenu} from '../server/menu.mjs';
import {orderDraft, orderView, sameDraft} from '../server/orders.mjs';

const context = {day: 'Tuesday', slot: 'lunch'};
const requestId = 'case-checkout-001';
const sample = {
  context,
  requestId,
  items: [{dishId: 'lemon-chicken-bowl', quantity: 2, unitPrice: 0.01}],
};
test('catalog has 24 unique dishes, two photos each and eight populated categories', () => {
  assert.equal(new Set(catalog.map((x) => x.id)).size, 24);
  assert.equal(new Set(catalog.map((x) => x.category)).size, 8);
  assert.equal(days.length, 7);
  for (let h = 0; h < 24; h++)
    assert.equal(
      slots.filter((s) =>
        s.startHour < s.endHour
          ? h >= s.startHour && h < s.endHour
          : h >= s.startHour || h < s.endHour,
      ).length,
      1,
    );
  for (const d of publicMenu('https://example.org/menu')) {
    assert.equal(new Set(d.images).size, 2);
    assert.ok(Number.isInteger(d.calories) && d.calories > 0);
    assert.ok(
      d.images.every((u) => u.startsWith('https://example.org/menu/dishes/')),
    );
    assert.ok(
      d.ingredients.length && Array.isArray(d.allergens) && d.price > 0,
    );
  }
});
test('checkout enforces menu pricing, deterministic idempotency and user isolation', () => {
  const a = orderDraft('a@example.com', sample),
    b = orderDraft('a@example.com', sample);
  assert.equal(a.total, 32);
  assert.equal(a.items[0].unitCalories, 560);
  assert.equal(orderView(a).totalCalories, 1120);
  const legacy = {...a, items: a.items.map(({unitCalories, ...item}) => item)};
  assert.equal(orderView(legacy).totalCalories, 1120);
  assert.equal(orderView({...a, items: [{...a.items[0], unitCalories: 500}]}).totalCalories, 1000);
  assert.equal(a._id, b._id);
  assert.notEqual(a._id, orderDraft('b@example.com', sample)._id);
  assert.equal(sameDraft(a, b), true);
  assert.equal(
    sameDraft(
      a,
      orderDraft('a@example.com', {
        ...sample,
        context: {day: 'Friday', slot: 'dinner'},
      }),
    ),
    false,
  );
  assert.equal('email' in orderView(a), false);
});
test('invalid items and overlapping quantities are rejected before recording an order', () => {
  for (const items of [
    [],
    [{dishId: 'made-up', quantity: 1}],
    [{dishId: 'hummus', quantity: 0}],
    [
      {dishId: 'hummus', quantity: 20},
      {dishId: 'hummus', quantity: 1},
    ],
  ]) {
    assert.throws(() => orderDraft('a@example.com', {...sample, items}), {
      status: 400,
    });
  }
  assert.throws(
    () =>
      orderDraft('a@example.com', {
        ...sample,
        context: {day: 'not a day', slot: 'lunch'},
      }),
    {status: 400},
  );
  assert.throws(
    () => orderDraft('a@example.com', {...sample, requestId: 'bad'}),
    {status: 400},
  );
});
