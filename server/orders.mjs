import {createHash} from 'node:crypto';
import {dishMap, validContext} from './menu.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export function orderDraft(email, input) {
  const {context, items, requestId} = input || {};
  if (!context || !validContext(context))
    throw new HttpError(400, 'Choose a valid day and time.');
  if (
    typeof requestId !== 'string' ||
    !/^[a-zA-Z0-9_-]{12,100}$/.test(requestId)
  )
    throw new HttpError(400, 'A checkout request ID is required.');
  if (!Array.isArray(items) || !items.length || items.length > 24)
    throw new HttpError(400, 'Choose at least one menu item.');
  const quantities = new Map();
  for (const item of items) {
    const dish = dishMap.get(item?.dishId);
    if (
      !dish ||
      !Number.isInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 20
    )
      throw new HttpError(400, 'Check the items and quantities in your order.');
    const qty = (quantities.get(dish.id) || 0) + item.quantity;
    if (qty > 20) throw new HttpError(400, 'Choose at most 20 of each dish.');
    quantities.set(dish.id, qty);
  }
  const lines = Array.from(quantities, ([dishId, quantity]) => {
    const dish = dishMap.get(dishId);
    return {dishId, name: dish.name, quantity, unitPrice: dish.price, unitCalories: dish.calories};
  });
  const id = createHash('sha256')
    .update(email + '\0' + requestId)
    .digest('hex')
    .slice(0, 32);
  return {
    _id: id,
    email,
    context: {day: context.day, slot: context.slot},
    items: lines,
    total:
      lines.reduce(
        (sum, line) => sum + Math.round(line.unitPrice * 100) * line.quantity,
        0,
      ) / 100,
    createdAt: new Date(),
  };
}
export function orderView({_id, createdAt, context, total, items, treat}) {
  // Older receipts predate calorie snapshots. Use today's estimate if the dish is still on the menu.
  const lines = items.map((item) => ({
    ...item,
    unitCalories: item.unitCalories ?? dishMap.get(item.dishId)?.calories ?? null,
  }));
  return {id: _id, createdAt, context, total, items: lines, totalCalories: sumCalories(lines), ...(treat ? {treat} : {})};
}
export function sumCalories(items) {
  if (items.some((item) => !Number.isInteger(item.unitCalories))) return null;
  return items.reduce((total, item) => total + item.unitCalories * item.quantity, 0);
}
export function sameDraft(a, b) {
  return (
    a.context.day === b.context.day &&
    a.context.slot === b.context.slot &&
    a.items.length === b.items.length &&
    a.items.every((item) =>
      b.items.some(
        (other) =>
          item.dishId === other.dishId && item.quantity === other.quantity,
      ),
    )
  );
}
