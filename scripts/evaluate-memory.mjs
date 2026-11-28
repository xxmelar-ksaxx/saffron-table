// Small, deterministic ablation for the walkthrough. Actual outcomes are evaluated against
// authored next orders. Each user's historical orders and held-out cases stay separate.
import { catalog as menu, dishMap } from '../server/menu.mjs';
import { recommend } from '../server/engine.mjs';

const diners = {
  Mira: [
    ['Monday', 'lunch', 'falafel-wrap'],
    ['Friday', 'lunch', 'salmon-grain-bowl'],
    ['Friday', 'dinner', 'lamb-chops'],
  ],
  Jamie: [
    ['Monday', 'breakfast', 'labneh-toast'],
    ['Saturday', 'breakfast', 'date-pancakes'],
    ['Monday', 'lunch', 'lemon-chicken-bowl'],
  ],
  Alex: [
    ['Wednesday', 'dinner', 'wild-mushroom-risotto'],
    ['Friday', 'dinner', 'harissa-salmon'],
    ['Friday', 'late', 'chicken-shawarma'],
  ],
  Noor: [
    ['Tuesday', 'afternoon', 'hummus'],
    ['Thursday', 'afternoon', 'pistachio-baklava'],
    ['Thursday', 'lunch', 'chicken-caesar'],
  ],
};
const counts = {
  flat: { top1: 0, priceError: 0 },
  contextual: { top1: 0, priceError: 0 },
};
const rows = [];
for (const [diner, habits] of Object.entries(diners)) {
  // The most frequent context has more visits. The test set contains a future order
  // for each context, independently of how many visits happened during training.
  const orders = habits.flatMap(([day, slot, id], i) =>
    Array.from({ length: [4, 3, 2][i] }, () => ({
      context: { day, slot },
      items: [{ dishId: id, unitPrice: dishMap.get(id).price, quantity: 1 }],
    })),
  );
  for (const [day, slot, expected] of habits) {
    const context = { day, slot };
    const row = { diner, day, slot, expected };
    for (const variant of Object.keys(counts)) {
      // Flat memory has the same catalog, user, order history, current menu time bias,
      // scoring function and constraints. All its past orders carry equal context weight.
      const history =
        variant === 'flat'
          ? orders.map((order) => ({ ...order, context }))
          : orders;
      const chosen = recommend({ menu, context, orders: history }).dishIds[0];
      row[variant] = chosen;
      counts[variant].top1 += Number(chosen === expected);
      counts[variant].priceError += Math.abs(
        dishMap.get(chosen).price - dishMap.get(expected).price,
      );
    }
    rows.push(row);
  }
}
console.table(rows);
console.log(
  'Authored repeat-order scenarios; simulated order histories. No LLM calls or database writes.',
);
for (const [variant, score] of Object.entries(counts)) {
  console.log(
    variant +
      ': ' +
      score.top1 +
      '/' +
      rows.length +
      ' matching first picks, mean absolute first-pick price difference $' +
      (score.priceError / rows.length).toFixed(2),
  );
}
