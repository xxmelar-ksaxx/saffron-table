import {sumCalories} from './orders.mjs';

export function calorieReply(query, menu, bagItems, orders) {
  const clarify = 'Which dishes should I count? I can total your bag, a confirmed order, or the dishes you’re considering.';
  const {source, orderNumber = 1, items = []} = query || {};
  if (!Array.isArray(items) || !['order', 'choices', 'bag'].includes(source)) return clarify;
  const ids = new Set(items.map((item) => item?.dishId));
  if (ids.has(undefined) || ids.size !== items.length) return clarify;
  let lines;
  let subject;
  if (source === 'order') {
    if (!orders.length) return 'You don’t have a confirmed order yet. Would you like the calorie estimate for your bag?';
    const order = Number.isInteger(orderNumber) && orders[orderNumber - 1];
    if (!order?.items?.length) return 'Which confirmed order would you like me to check?';
    lines = order.items;
    subject = orderNumber === 1 ? 'Your last confirmed order' : 'That confirmed order';
  } else if (source === 'bag') {
    if (!bagItems.length) return 'Your bag is empty, so its total is 0 kcal.';
    lines = bagItems;
    subject = 'Your bag';
  } else {
    if (!items.length || items.some((item) => !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000)) return clarify;
    lines = items.map(({dishId, quantity}) => ({dishId, quantity}));
    subject = 'Your selection';
  }
  if (source !== 'choices' && ids.size) {
    lines = lines.filter((item) => ids.has(item.dishId));
    if (lines.length !== ids.size) return clarify;
    subject = source === 'bag' ? 'Your bag selection' : 'Your selection from that order';
  }
  const catalog = new Map(menu.map((dish) => [dish.id, dish]));
  const servings = lines.map((item) => {
    const dish = catalog.get(item.dishId);
    return {
      name: item.name ?? dish?.name,
      quantity: item.quantity,
      unitCalories: item.unitCalories ?? dish?.calories,
    };
  });
  const total = sumCalories(servings);
  if (total === null) return 'A dish in that selection has no calorie estimate, so I can’t give a complete total.';
  const format = (n) => n.toLocaleString('en-US');
  if (servings.length === 1 && servings[0].quantity === 1)
    return subject + ' has one serving of ' + servings[0].name + ', about ' + format(total) + ' kcal.';
  const breakdown = servings.map(({name, quantity, unitCalories}) =>
    quantity === 1 ? name + ' (' + format(unitCalories) + ' kcal)' :
      quantity + ' × ' + name + ' (' + format(unitCalories * quantity) + ' kcal)',
  );
  return subject + ' comes to about ' + format(total) + ' kcal for ' + new Intl.ListFormat('en-US').format(breakdown) + '.';
}
