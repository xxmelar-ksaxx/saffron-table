const asList = (values) => new Intl.ListFormat('en-US').format(values);
const validCount = (n) => Number.isInteger(n) && n >= 1 && n <= 20;

export function editBag(edits, bagItems, menu, eligible) {
  const bag = new Map(bagItems.map(({dishId, quantity}) => [dishId, quantity]));
  if (!Array.isArray(edits) || !edits.length || edits.length > menu.length + 1)
    return {reply: 'Which dishes and quantities would you like to change?'};
  const changes = [];
  for (const edit of edits) {
    if (edit?.op === 'clear') {
      if (edits.length === 1 && !bag.size)
        return {reply: 'Your bag is already empty.'};
      bag.clear();
      changes.push('cleared your bag');
      continue;
    }
    const dish = menu.find((d) => d.id === edit?.dishId);
    if (!dish) return {reply: 'Which menu item did you mean?'};
    const before = bag.get(dish.id) || 0;
    const q = edit.quantity;
    if (
      edit.op !== 'delete' &&
      !(edit.op === 'set' && q === 0) &&
      !validCount(q)
    )
      return {
        reply:
          'What quantity of ' +
          dish.name +
          ' should I use? The limit is 20 per dish.',
      };
    let after;
    switch (edit.op) {
      case 'add':
        after = before + q;
        break;
      case 'set':
        after = q;
        break;
      case 'remove':
        after = before - q;
        break;
      case 'delete':
        after = 0;
        break;
      default:
        return {reply: 'How would you like me to change ' + dish.name + '?'};
    }
    if (!before && (edit.op === 'delete' || edit.op === 'remove'))
      return {
        reply: dish.name + ' isn’t in your bag. Which item did you mean?',
      };
    if (after < 0 || after > 20)
      return {
        reply:
          'Your bag currently has ' +
          before +
          ' × ' +
          dish.name +
          '. What quantity would you like, from 0 to 20?',
      };
    if (after > before && !eligible(dish))
      return {
        reply:
          dish.name +
          ' conflicts with a restriction or limit for this meal. Would you like another option?',
      };
    if (after === before) continue;
    if (after === 0) {
      bag.delete(dish.id);
      changes.push('removed ' + dish.name);
    } else {
      bag.set(dish.id, after);
      changes.push(
        (after > before
          ? 'added ' + (after - before)
          : 'removed ' + (before - after)) +
          ' × ' +
          dish.name,
      );
    }
  }
  if (!changes.length) return {reply: 'Your bag already has those quantities.'};
  return {
    reply:
      'I’ve ' +
      asList(changes) +
      '.' +
      (bag.size ? ' Would you like anything else?' : ' Your bag is empty.'),
    bagAction: {
      type: 'edit',
      items: Array.from(bag, ([dishId, quantity]) => ({dishId, quantity})),
    },
  };
}

export function checkGroup(proposal, menu, eligible) {
  const {partySize, items, categories = []} = proposal || {};
  if (
    !Number.isInteger(partySize) ||
    partySize < 2 ||
    !Array.isArray(items) ||
    !items.length
  )
    return 'Specify the group size and dishes with quantities.';
  const ids = new Set();
  const selected = [];
  let mains = 0;
  for (const line of items) {
    const dish = menu.find((d) => d.id === line?.dishId);
    if (
      !dish ||
      ids.has(dish.id) ||
      !validCount(line.quantity) ||
      !['main', 'extra'].includes(line.course)
    )
      return 'Use distinct catalog dishes with valid quantities and courses.';
    if (!eligible(dish))
      return (
        dish.name +
        ' conflicts with a restriction or spending limit. Choose a compatible dish.'
      );
    if (line.course === 'main') mains += line.quantity;
    selected.push(dish);
    ids.add(dish.id);
  }
  if (mains !== partySize)
    return (
      'The main quantities must sum to ' +
      partySize +
      '. Put additional sides or shared dishes under extra.'
    );
  if (
    !Array.isArray(categories) ||
    categories.some(
      (category) => !selected.some((d) => d.category === category),
    )
  )
    return 'Include each requested menu category in the proposal.';
  return null;
}

export function describeGroup(proposal, menu, exclusions) {
  const lines = proposal.items.map((item) => ({
    ...item,
    dish: menu.find((d) => d.id === item.dishId),
  }));
  const total = lines.reduce(
    (sum, {dish, quantity}) => sum + dish.price * quantity,
    0,
  );
  return (
    'For ' +
    proposal.partySize +
    ' people, I’d suggest ' +
    asList(lines.map(({quantity, dish}) => quantity + ' × ' + dish.name)) +
    ' ($' +
    total +
    ' total). ' +
    (exclusions.length
      ? 'I left out dishes listing ' + asList([...new Set(exclusions)]) + '. '
      : '') +
    'Would you like me to add these to your bag?'
  );
}
