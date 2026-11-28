import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from './menu.mjs';
import {editBag, checkGroup} from './bag-edits.mjs';

const bag = [
  {dishId: 'fattoush', quantity: 3},
  {dishId: 'hummus', quantity: 1},
];
const allowed = (dish) => !dish.allergens.includes('egg');
const apply = (edits) => editBag(edits, bag, catalog, allowed);

test('compound bag edits apply together and respect additions, line deletion and quantity changes', () => {
  const edits = [
    {op: 'remove', dishId: 'fattoush', quantity: 1},
    {op: 'delete', dishId: 'hummus'},
    {op: 'add', dishId: 'shish-tawook', quantity: 3},
    {op: 'set', dishId: 'fattoush', quantity: 1},
  ];
  assert.deepEqual(apply(edits).bagAction.items, [
    {dishId: 'fattoush', quantity: 1},
    {dishId: 'shish-tawook', quantity: 3},
  ]);
  assert.deepEqual(apply([{op: 'clear'}]).bagAction.items, []);
  assert.equal(bag[0].quantity, 3);
  for (const invalid of [
    {op: 'add', dishId: 'date-pancakes', quantity: 1},
    {op: 'set', dishId: 'fattoush', quantity: 21},
    {op: 'remove', dishId: 'fattoush', quantity: 4},
    {op: 'delete', dishId: 'shish-tawook'},
    {op: 'add', dishId: 'imaginary', quantity: 1},
  ])
    assert.equal(apply([edits[0], invalid]).bagAction, undefined);
});

test('a shared dinner covers each guest, respects exclusions and includes the requested side', () => {
  const main = {dishId: 'shish-tawook', quantity: 4, course: 'main'};
  const side = {dishId: 'fattoush', quantity: 1, course: 'extra'};
  const validate = (items) =>
    checkGroup({partySize: 4, categories: ['Salads'], items}, catalog, allowed);
  assert.equal(validate([main, side]), null);
  assert.ok(validate([{...main, quantity: 3}, side]));
  assert.ok(validate([main]));
  assert.ok(validate([main, {...side, dishId: 'chicken-caesar'}]));
});
