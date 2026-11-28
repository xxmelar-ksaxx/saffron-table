import {
  allergenGroups,
  containsTerm,
  hasAllergen,
  norm,
  parseConversation,
  refersToOffer,
  validAction,
} from './interpret.mjs';
import { checkGroup, describeGroup, editBag } from './bag-edits.mjs';
import { calorieReply } from './calories.mjs';
import { answerMenuQuestion } from './speaker.mjs';

const money = (n) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: Number.isInteger(n) ? 0 : 2,
  }).format(n);
const slotLabel = {
  breakfast: 'breakfast',
  lunch: 'lunch',
  afternoon: 'afternoon orders',
  dinner: 'dinner',
  late: 'late-night orders',
};
const list = (xs) =>
  new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' }).format(
    xs,
  );
const starterPicks = {
  breakfast: ['shakshuka', 'labneh-toast', 'date-pancakes'],
  lunch: ['lemon-chicken-bowl', 'falafel-wrap', 'chicken-caesar'],
  afternoon: ['hummus', 'labneh-toast', 'pistachio-baklava'],
  dinner: ['shish-tawook', 'wild-mushroom-risotto', 'harissa-salmon'],
  late: ['chicken-shawarma', 'halloumi-bites', 'chocolate-tahini-brownie'],
};
// The restaurant uses a Monday–Sunday service week. The demo's day selector chooses
// a weekday within this week; merely moving it never advances the service week.
const restaurantDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Riyadh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
export function serviceWeek(now = new Date()) {
  const parts = Object.fromEntries(
    restaurantDate.formatToParts(new Date(now)).map((p) => [p.type, p.value]),
  );
  const day = new Date(
    Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)),
  );
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}
const listFields = new Set(['like', 'avoid', 'allergen', 'diet', 'want']);
const cleanRules = (rules) =>
  Array.isArray(rules)
    ? rules
        .filter((r) => r && typeof r === 'object' && !Array.isArray(r))
        .slice(-120)
    : [];
const current = (rule, context) =>
  (!rule.day || norm(rule.day) === norm(context.day)) &&
  (!rule.slot || rule.slot === context.slot);
const scoped = (rule) =>
  [rule.day, slotLabel[rule.slot]].filter(Boolean).join(' ');
const specific = (rule) => Number(!!rule.day) + Number(!!rule.slot);
function sameValue(a, b) {
  if (a.field === 'allergen' && b.field === 'allergen')
    return (
      allergenGroups(a.value).join('|') === allergenGroups(b.value).join('|')
    );
  return a.value === b.value;
}
function applyAction(rules, a) {
  const sameScope = (r) =>
    (r.day || null) === a.day && (r.slot || null) === a.slot;
  const opposite =
    a.field === 'like' ? 'avoid' : a.field === 'avoid' ? 'like' : null;
  const kept = rules.filter((r) => {
    if (!sameScope(r)) return true;
    if (r.field === opposite && a.op === 'set' && sameValue(r, a)) return false;
    if (r.field !== a.field) return true;
    return listFields.has(a.field) && !sameValue(r, a);
  });
  if (a.op === 'set') {
    const { op, scope, ...rule } = a;
    kept.push(rule);
  }
  return kept.slice(-120);
}
function updateRules(preferences, constraints, actions, replaceOfflineWant) {
  let saved = cleanRules(preferences?.rules),
    session = cleanRules(constraints?.rules);
  if (
    replaceOfflineWant &&
    actions.some((a) => a.field === 'want' && a.op === 'set')
  )
    session = session.filter((r) => r.field !== 'want');
  for (const action of actions) {
    const a = validAction(action);
    if (!a) continue;
    if (a.scope === 'saved') {
      saved = applyAction(saved, a);
      // An explicit durable edit supersedes an old one-order setting for the same fact.
      session = session.filter(
        (r) =>
          r.field !== a.field || (listFields.has(a.field) && !sameValue(r, a)),
      );
    } else {
      session = applyAction(session, a);
    }
  }
  return { preferences: { rules: saved }, constraints: { rules: session } };
}
function valueRules(rules, field) {
  return rules.filter((r) => r.field === field);
}
const last = (rules, field) => valueRules(rules, field).at(-1);
function dietMatches(dish, diet) {
  const tags = dish.tags.map(norm);
  if (diet === 'pescatarian')
    return (
      ['vegetarian', 'vegan', 'seafood', 'fish'].some((tag) =>
        tags.includes(tag),
      ) &&
      !['beef', 'steak', 'chicken', 'pork', 'lamb', 'bacon'].some((meat) =>
        dish.ingredients.some((ingredient) => containsTerm(ingredient, meat)),
      )
    );
  if (diet === 'vegetarian')
    return tags.includes('vegetarian') || tags.includes('vegan');
  return tags.includes(diet);
}
function termMatches(dish, term) {
  if (['vegan', 'vegetarian', 'pescatarian'].includes(term))
    return dietMatches(dish, term);
  if (term === 'gluten free') return !hasAllergen(dish, 'gluten');
  if (term === 'dairy free') return !hasAllergen(dish, 'milk');
  if (term === 'spicy') return dish.spice >= 2;
  if (term === 'mild') return dish.spice <= 1;
  if (term === 'meat') return !dietMatches(dish, 'vegetarian');
  if (term === 'red meat')
    return ['beef', 'lamb', 'pork'].some((meat) =>
      dish.ingredients.some((item) => containsTerm(item, meat)),
    );
  if (
    [
      'dairy',
      'gluten',
      'nuts',
      'tree nuts',
      'seafood',
      'milk',
      'fish',
      'shellfish',
      'sesame',
      'peanuts',
      'eggs',
      'soy',
    ].includes(term)
  )
    return hasAllergen(dish, term);
  const searchable = [
    dish.name,
    dish.category,
    ...dish.ingredients,
    ...dish.tags,
  ];
  return searchable.some((value) => containsTerm(value, term));
}
function hardMatch(dish, rules) {
  return rules.every((r) => {
    switch (r.field) {
      case 'diet':
        return dietMatches(dish, r.value);
      case 'allergen':
        return (
          Array.isArray(dish.allergens) &&
          Array.isArray(dish.ingredients) &&
          !hasAllergen(dish, r.value)
        );
      case 'avoid':
        return !termMatches(dish, r.value);
      case 'want':
        return r.match === 'semantic' || termMatches(dish, r.value);
      case 'budget':
        return r.exclusive ? dish.price < r.value : dish.price <= r.value;
      default:
        return true;
    }
  });
}
function percentile(sorted, p) {
  const pos = (sorted.length - 1) * p,
    lo = Math.floor(pos);
  return sorted[lo] + (sorted[Math.ceil(pos)] - sorted[lo]) * (pos - lo);
}
function orderSample(order, byId) {
  if (order.recallOnly) return null;
  const items = (order.items || []).filter(
    (i) =>
      i.dishId !== order.treat?.dishId &&
      byId.has(i.dishId) &&
      i.quantity > 0 &&
      Number.isFinite(i.unitPrice) &&
      i.unitPrice >= 0,
  );
  if (!items.length) return null;
  const count = items.reduce((n, i) => n + i.quantity, 0);
  const perDish =
    items.reduce((n, i) => n + i.unitPrice * i.quantity, 0) / count;
  return { ctx: order.context || {}, items, perDish };
}
function historyProfile(menu, orders, ctx) {
  const byId = new Map(menu.map((d) => [d.id, d]));
  const all = orders.map((order) => orderSample(order, byId)).filter(Boolean);
  const sameTime = all.filter((s) => s.ctx.slot === ctx.slot);
  const exact = sameTime.filter((s) => s.ctx.day === ctx.day);
  const cohort =
    exact.length >= 2 ? exact : sameTime.length >= 2 ? sameTime : all;
  const label =
    exact.length >= 2
      ? ctx.day + ' ' + slotLabel[ctx.slot]
      : sameTime.length >= 2
        ? slotLabel[ctx.slot]
        : 'previous';
  const prices = cohort.map((s) => s.perDish).sort((a, b) => a - b);
  const range =
    prices.length >= 2
      ? {
          median: percentile(prices, 0.5),
          low: Math.floor(percentile(prices, 0.25)),
          high: Math.ceil(percentile(prices, 0.75)),
          label,
          count: prices.length,
        }
      : null;
  const evidence = new Map();
  function record(feature, weight) {
    evidence.set(feature, (evidence.get(feature) || 0) + weight);
  }
  for (const sample of all) {
    // At a different time the evidence is deliberately weak. Every order contributes once per feature.
    const weight =
      sample.ctx.slot === ctx.slot
        ? sample.ctx.day === ctx.day
          ? 1
          : 0.5
        : 0.09;
    const features = new Set();
    for (const item of sample.items) {
      const d = byId.get(item.dishId);
      features.add('dish:' + d.id);
      features.add('cat:' + d.category);
      for (const tag of d.tags) {
        // Diet/allergy/spending restrictions can only be declared; never infer them from an order.
        if (
          !['gluten-free', 'vegetarian', 'vegan', 'high-protein'].includes(tag)
        )
          features.add('tag:' + tag);
      }
    }
    for (const f of features) record(f, weight);
  }
  const peers = sameTime
    .filter((s) => s.ctx.day !== ctx.day)
    .map((s) => s.perDish)
    .sort((a, b) => a - b);
  const occasional =
    exact.length >= 3 &&
    peers.length >= 3 &&
    range.median >= percentile(peers, 0.5) * 1.3;
  const counts = new Map();
  for (const sample of cohort) {
    for (const category of new Set(
      sample.items.map((item) => byId.get(item.dishId).category),
    )) {
      counts.set(category, (counts.get(category) || 0) + 1);
    }
  }
  const favorite = [...counts].sort((a, b) => b[1] - a[1])[0];
  const taste =
    favorite && favorite[1] >= 2 && favorite[1] > cohort.length / 2
      ? 'You chose ' +
        favorite[0] +
        ' on ' +
        favorite[1] +
        ' of ' +
        cohort.length +
        ' ' +
        label +
        ' orders.'
      : null;
  return { evidence, range, occasional, taste };
}
const styleTerms = new Map([
  ['grilled', 'grilled'],
  ['light', 'light'],
  ['spicy', 'spicy'],
  ['mild', 'mild'],
  ['sweet', 'sweet'],
  ['savory', 'savory'],
  ['creamy', 'creamy'],
  ['crunchy', 'crunchy'],
  ['smoky', 'smoky'],
  ['garlicky', 'garlicky'],
  ['earthy', 'earthy'],
  ['cheesy', 'cheesy'],
  ['floral', 'floral'],
  ['fluffy', 'fluffy'],
  ['shareable', 'shareable'],
  ['crispy', 'crispy'],
  ['citrus', 'citrusy'],
  ['high protein', 'high-protein'],
  ['gluten free', 'gluten-free'],
  ['vegan', 'vegan'],
  ['vegetarian', 'vegetarian'],
]);
const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);
function tasteLabel(value) {
  return styleTerms.has(value) ? styleTerms.get(value) + ' dishes' : value;
}
function tasteReason(dish, term) {
  const ingredients = list(dish.ingredients.slice(0, 2));
  if (styleTerms.has(term))
    return capitalize(styleTerms.get(term)) + ', with ' + ingredients + '.';
  const matching = dish.ingredients.find((i) => containsTerm(i, term));
  if (matching) {
    const other = dish.ingredients.find((i) => i !== matching);
    return 'Features ' + matching + (other ? ' with ' + other : '') + '.';
  }
  return (
    'A pick for your taste in ' +
    tasteLabel(term) +
    ', made with ' +
    ingredients +
    '.'
  );
}
function ruleText(r) {
  const labels = {
    like: 'you enjoy ' + tasteLabel(r.value),
    avoid: 'you avoid ' + tasteLabel(r.value),
    allergen: 'you avoid ' + r.value + ' because of an allergy or intolerance',
    diet: 'you follow a ' + r.value + ' diet',
    spice: 'you prefer ' + r.value + ' dishes',
    budget:
      (r.exclusive ? 'your limit is under ' : 'your limit is ') +
      (r.field === 'budget' ? money(r.value) : ''),
    usualBudget:
      'you usually spend around ' +
      (r.field === 'usualBudget' ? money(r.value) : '') +
      ' per dish',
    treat:
      r.cadence === 'weekly'
        ? 'you enjoy one treat each week'
        : 'you like an occasional treat',
    want: 'you asked for ' + r.value,
  };
  return labels[r.field];
}
function rangeText(range) {
  const band =
    range.low === range.high
      ? 'around ' + money(range.low)
      : money(range.low) + '–' + money(range.high);
  return (
    'Across ' +
    range.count +
    ' ' +
    range.label +
    ' orders, your typical price per dish is ' +
    band +
    '.'
  );
}
function contextualRules(preferences, constraints, ctx, menu) {
  const saved = cleanRules(preferences?.rules)
    .filter((r) => current(r, ctx))
    .sort((a, b) => specific(a) - specific(b));
  const session = cleanRules(constraints?.rules)
    .filter((r) => current(r, ctx))
    .sort((a, b) => specific(a) - specific(b));
  // For scalar settings, a more specific statement or an explicit current request takes precedence.
  const ordered = [...saved, ...session].map((rule) => {
    if (rule.field !== 'want' || rule.match) return rule;
    // Older profiles stored texture, occasion, and ingredient requests in one
    // field. Only a concrete food reference is an exact filter. An untagged
    // dish can still meet a descriptive request through its ingredients.
    const concrete = menu.some((dish) =>
      [dish.name, dish.category, ...dish.ingredients].some((food) =>
        containsTerm(food, rule.value),
      ),
    );
    return { ...rule, match: concrete ? 'literal' : 'semantic' };
  });
  const effective = ordered.filter(
    (r) =>
      !['budget', 'usualBudget', 'spice', 'treat'].includes(r.field) ||
      last(ordered, r.field) === r,
  );
  return { saved, session, effective };
}
function rank(input, options = {}) {
  const {
    menu = [],
    preferences = {},
    orders = [],
    context = {},
    constraints = {},
  } = input;
  const ctx = { day: context.day || 'Monday', slot: context.slot || 'lunch' };
  const { saved, effective } = contextualRules(
    preferences,
    constraints,
    ctx,
    menu,
  );
  // Receipts are observations. A single exact match is enough for recall.
  const sameSlot = orders.filter(
    (o) => o.context?.slot === ctx.slot && o.items?.length,
  );
  const sameWeekday = sameSlot.find((o) => o.context.day === ctx.day);
  const previous = sameWeekday ?? sameSlot[0];
  const previousIds = (previous?.items || [])
    .map((item) => item.dishId)
    .filter((id) => menu.some((d) => d.id === id));
  const previousMeal = previousIds.length
    ? {
        occasion: [
          sameWeekday ? ctx.day : null,
          mealConversation[ctx.slot].occasion,
        ]
          .filter(Boolean)
          .join(' '),
        dishIds: previousIds,
      }
    : null;
  const { evidence, range, occasional, taste } = historyProfile(
    menu,
    orders,
    ctx,
  );
  const insights = saved.map(
    (r) =>
      (scoped(r)
        ? 'For ' + scoped(r) + ', ' + ruleText(r)
        : capitalize(ruleText(r))) + '.',
  );
  if (previousMeal)
    insights.push(
      'Your last ' +
        previousMeal.occasion +
        ' order included ' +
        list(previousIds.map((id) => menu.find((d) => d.id === id).name)) +
        '.',
    );
  if (range) insights.push(rangeText(range));
  if (taste) insights.push(taste);
  if (occasional)
    insights.push(
      'Your confirmed ' +
        ctx.day +
        ' ' +
        slotLabel[ctx.slot] +
        ' orders typically cost more per dish than your ' +
        slotLabel[ctx.slot] +
        ' orders on other days.',
    );
  const slot = slotLabel[ctx.slot] || 'this time';
  const treatRule = last(effective, 'treat');
  const weekly = treatRule?.cadence === 'weekly';
  const weekOf = serviceWeek(input.now);
  const consumed =
    input.consumedTreat ||
    orders.find((o) => o.treat?.weekOf === weekOf)?.treat;
  const paidTreat = consumed?.weekOf === weekOf ? consumed : null;
  const hasWeeklyRule = cleanRules(preferences?.rules).some(
    (r) => r.field === 'treat' && r.cadence === 'weekly',
  );
  const treat =
    Boolean(treatRule || occasional) && !(hasWeeklyRule && paidTreat);
  if (hasWeeklyRule && paidTreat) {
    const consumedDish = menu.find((d) => d.id === paidTreat.dishId);
    if (consumedDish)
      insights.push(
        'Your confirmed ' +
          consumedDish.name +
          ' counted as this week’s treat.',
      );
  }
  const cap = last(effective, 'budget');
  const budgetTarget = last(effective, 'usualBudget')?.value ?? range?.median;
  const spice = last(effective, 'spice')?.value;
  const likes = valueRules(effective, 'like');
  const wanted = valueRules(effective, 'want');
  const starters = starterPicks[ctx.slot] || [];
  const ranked = [];
  for (const dish of menu) {
    if (options.exclude?.has(dish.id)) continue;
    if (
      hasWeeklyRule &&
      paidTreat?.dishId === dish.id &&
      !options.focus?.includes(dish.id) &&
      !valueRules(effective, 'want').some((w) => termMatches(dish, w.value))
    )
      continue;
    if (!hardMatch(dish, effective)) continue;
    if (options.focus?.length && !options.focus.includes(dish.id)) continue;
    let score = dish.slots.includes(ctx.slot) ? 5 : 0;
    const starter = starters.indexOf(dish.id);
    if (starter >= 0) score += (3 - starter) * 0.45;
    const matchingWants = wanted.filter((rule) =>
      termMatches(dish, rule.value),
    );
    score +=
      matchingWants.filter((rule) => rule.match === 'semantic').length * 4;
    const reasons = matchingWants.map((rule) => tasteReason(dish, rule.value));
    const ingredients = list(dish.ingredients.slice(0, 2));
    for (const l of likes)
      if (termMatches(dish, l.value)) {
        score += 6 + specific(l);
        reasons.push(tasteReason(dish, l.value));
      }
    if (spice) {
      const rightHeat =
        spice === 'mild'
          ? dish.spice <= 1
          : spice === 'medium'
            ? dish.spice === 2
            : dish.spice >= 2;
      // An explicit mild request is stricter than an inferred taste or a time-of-day match.
      if (!rightHeat && spice === 'mild') continue;
      score += rightHeat ? 6 : -7;
      if (rightHeat)
        reasons.push(capitalize(spice) + ' heat, with ' + ingredients + '.');
    }
    const direct = evidence.get('dish:' + dish.id) || 0;
    const category = evidence.get('cat:' + dish.category) || 0;
    const tagFit = Math.max(
      0,
      ...dish.tags.map((tag) => evidence.get('tag:' + tag) || 0),
    );
    score +=
      Math.min(5, direct * 2) + Math.min(3, category) + Math.min(2, tagFit);
    if (direct >= 0.5)
      reasons.push('A previous pick of yours, made with ' + ingredients + '.');
    else if (category >= 1)
      reasons.push(
        'You’ve ordered from ' + dish.category + ' at this time before.',
      );
    if (budgetTarget != null) {
      const distance =
        Math.abs(dish.price - budgetTarget) / Math.max(budgetTarget, 1);
      score += Math.max(-2, 3.5 - distance * 8);
      if (range && dish.price >= range.low && dish.price <= range.high)
        reasons.push(
          'Fits your usual price per dish for ' + range.label + ' orders.',
        );
    }
    if (cap)
      reasons.unshift(
        capitalize(ingredients) +
          ', within your ' +
          money(cap.value) +
          ' limit.',
      );
    if (!reasons.length)
      reasons.push(
        dish.slots.includes(ctx.slot)
          ? 'From our ' +
              mealConversation[ctx.slot].occasion +
              ' menu, with ' +
              ingredients +
              '.'
          : 'Made with ' + ingredients + '.',
      );
    ranked.push({ dish, score, reason: reasons[0] });
  }
  // Soft tastes and order history rank the appropriate daypart first. An explicit
  // dish reference spans the whole menu, as can a craving with no in-slot match.
  // Catalog meal tags are defaults. Confirmed choices and explicitly
  // meal-specific tastes are also evidence of what this diner eats here.
  const contextual = ranked.filter(({ dish }) =>
    dish.slots.includes(ctx.slot) || previousIds.includes(dish.id) ||
    likes.some((rule) => rule.slot === ctx.slot && termMatches(dish, rule.value)),
  );
  const candidates =
    contextual.length && !options.focus?.length && !options.fullMenu
      ? contextual
      : ranked;
  candidates.sort((a, b) =>
    options.topic === 'cheapest'
      ? a.dish.price - b.dish.price || b.score - a.score
      : b.score - a.score,
  );
  const repeat =
    !treat &&
    !wanted.length &&
    !options.focus?.length &&
    options.topic !== 'cheapest' &&
    candidates.find(
      ({ dish }) =>
        previousIds.includes(dish.id),
    );
  if (repeat) {
    candidates.splice(candidates.indexOf(repeat), 1);
    candidates.unshift(repeat);
  }
  const selected = candidates.slice(0, 3);
  let treatOffer = null;
  if (
    treat &&
    options.topic !== 'cheapest' &&
    !options.focus?.length &&
    selected.length >= 2
  ) {
    // The reference price stays stable when a one-order cap narrows the candidates.
    const prices = menu
      .filter((dish) => dish.slots.includes(ctx.slot))
      .map((dish) => dish.price)
      .sort((a, b) => a - b);
    const usual =
      budgetTarget ||
      (prices.length ? percentile(prices, 0.5) : selected[0].dish.price);
    const premiumThreshold = usual * 1.2;
    const everyday = candidates.find(
      (item) => item.dish.price < premiumThreshold,
    );
    const special = contextual
      .filter((item) => item.dish.price >= premiumThreshold)
      .sort((a, b) => b.dish.price - a.dish.price || b.score - a.score)[0];
    if (special && everyday) {
      const extra = candidates.find(
        (item) => item !== special && item !== everyday,
      );
      const reason =
        'A higher-priced option for your ' +
        (scoped(treatRule || {}) || ctx.day + ' ' + slot) +
        ' treat.';
      selected.splice(
        0,
        selected.length,
        everyday,
        { ...special, reason },
        ...(extra ? [extra] : []),
      );
      if (weekly)
        treatOffer = {
          dishId: special.dish.id,
          weekOf,
          day: ctx.day,
          slot: ctx.slot,
        };
    }
  }
  // The opening carousel has three places. A conversational menu search
  // can examine every eligible dish, including those outside this daypart.
  const initial = new Set(selected.map((s) => s.dish.id));
  const results = options.fullMenu
    ? [...selected, ...candidates.filter((s) => !initial.has(s.dish.id))]
    : selected;
  const reasons = Object.fromEntries(results.map((s) => [s.dish.id, s.reason]));
  return {
    previousMeal,
    mealDishIds: contextual.map(({ dish }) => dish.id),
    repeatDishId: repeat ? repeat.dish.id : null,
    dishIds: results.map((s) => s.dish.id),
    reasons,
    insights: [...new Set(insights)].slice(-12),
    treatOffer,
  };
}
export function recommend(input) {
  return rank(input);
}

// Called against the server-side menu and profile when checkout is confirmed. Repeated
// browsing, cart changes and cancelled confirmations cannot consume a weekly treat.
export function confirmedTreat(input) {
  const { treatOffer } = rank(input);
  if (
    !treatOffer ||
    !input.items?.some((i) => i.dishId === treatOffer.dishId && i.quantity > 0)
  )
    return null;
  return treatOffer;
}

function detail(d, topic) {
  const lead = d.name + ' (' + money(d.price) + ')';
  switch (topic) {
    case 'allergens':
      return (
        lead +
        (d.allergens.length
          ? ' lists ' + list(d.allergens) + ' as allergens.'
          : ' has no allergens listed in the menu.') +
        ' Ingredients include ' +
        list(d.ingredients) +
        '.'
      );
    case 'ingredients':
      return lead + ' contains ' + list(d.ingredients) + '.';
    case 'spice':
      return lead + ' has a spice rating of ' + d.spice + ' out of 3.';
    case 'price':
    case 'cheapest':
      return d.name + ' costs ' + money(d.price) + '.';
    default:
      return lead + ' — ' + d.description;
  }
}
const mealConversation = {
  breakfast: { hello: 'Good morning!', occasion: 'breakfast' },
  lunch: { hello: 'Hi there!', occasion: 'lunch' },
  afternoon: { hello: 'Good afternoon!', occasion: 'afternoon snack' },
  dinner: { hello: 'Good evening!', occasion: 'dinner' },
  late: { hello: 'Hi there!', occasion: 'late-night bite' },
};
function focalOffer(message, menu) {
  if (!message || message.displayOnly) return null;
  const cards = message.dishIds || [];
  if (Object.hasOwn(message, 'offerDishId'))
    return cards.includes(message.offerDishId) ? message.offerDishId : null;
  // Older transcripts have no offer marker. Recognize a single, explicitly
  // recommended dish in the prose, never just the first card in a carousel.
  const text = norm(message.text ?? message.reply ?? message.content);
  if (
    !/\b(?:id (?:suggest|pick|try|go with|recommend)|i recommend|how about|lowest priced match is)\b/.test(
      text,
    )
  )
    return null;
  const named = menu.filter(
    (d) => cards.includes(d.id) && containsTerm(text, d.name),
  );
  return named.length === 1 ? named[0].id : null;
}
const quantities = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];
function requestedQuantity(text, defaultCount = 1) {
  // Prices quoted back to the assistant are never serving counts.
  text = text.replace(
    /\$\s*\d+(?:\.\d{1,2})?|\b\d+(?:\.\d{1,2})?\s*(?:dollars?|usd)\b/gi,
    ' ',
  );
  if (
    /[-−]\s*\d|\d[./-]\d|\b(?:half|dozen|couple|pair|double|triple|few|several|hundred|thousand|thirty|forty|fifty|sixty|seventy|eighty|ninety|minus|negative|each|both)\b/i.test(
      text,
    )
  )
    return null;
  const words = norm(text).replace(
    /\b(?:first|second|third|last) one\b|\b(?:number|option|dish|card) [1-3]\b/g,
    '',
  );
  const counts = words
    .split(' ')
    .filter((w) => /^\d+$/.test(w) || quantities.includes(w));
  if (!counts.length) return defaultCount;
  const value = /^\d+$/.test(counts[0])
    ? Number(counts[0])
    : quantities.indexOf(counts[0]);
  return counts.length === 1 && value >= 1 && value <= 20 ? value : null;
}
// Validate a model-selected reference against the actual offer, screen, menu or bag.
// Each source is a capability: a valid catalog ID alone never authorizes adding it.
function modelDish(selection, { menu, text, lastTurn, cards, bagItems }) {
  if (!selection || typeof selection.dishId !== 'string') return null;
  const dish = menu.find((item) => item.id === selection.dishId);
  if (!dish) return null;
  if (selection.source === 'card' || selection.source === 'menu') {
    if (
      selection.position != null &&
      (!Number.isInteger(selection.position) ||
        cards[selection.position - 1] !== dish.id)
    )
      return null;
    // A name and a card can refer to the same visible dish. DeepSeek resolves
    // the meaning; the actual display grounds the ID without a second proof.
    if (cards.includes(dish.id)) return dish;
  }
  switch (selection.source) {
    case 'offer':
      return focalOffer(lastTurn, menu) === dish.id ? dish : null;
    case 'menu': {
      const mention = norm(selection.mention);
      if (containsTerm(text, dish.name)) return dish;
      if (mention.length < 3 || !containsTerm(text, mention)) return null;
      const matches = menu.filter(
        (item) =>
          containsTerm(item.name, mention) || containsTerm(item.id, mention),
      );
      return matches.length === 1 && matches[0].id === dish.id ? dish : null;
    }
    case 'bag':
      return bagItems.some((item) => item.dishId === dish.id) ? dish : null;
    case 'clarification': {
      const referenced = menu.filter((item) =>
        containsTerm(lastTurn?.text, item.name),
      );
      return lastTurn?.awaitingSelection &&
        referenced.length === 1 &&
        referenced[0].id === dish.id
        ? dish
        : null;
    }
    default:
      return null;
  }
}
function askForDish(cards, menu) {
  const choices = cards
    .map((id) => menu.find((d) => d.id === id)?.name)
    .filter(Boolean);
  return {
    reply: choices.length
      ? 'Which dish would you like me to add — ' +
        new Intl.ListFormat('en-US', { type: 'disjunction' }).format(choices) +
        '?'
      : 'Which dish would you like me to add to your bag?',
    awaitingSelection: true,
  };
}
function respondToBag({
  plan,
  text,
  messages,
  menu,
  bagItems,
  state,
  context,
}) {
  const lastTurn = messages.findLast(
    (m) => m.role === 'assistant' && !m.displayOnly,
  );
  const cards =
    messages.findLast((m) => m.role === 'assistant' && m.dishIds?.length)
      ?.dishIds || [];
  // Offline fixtures interpret short answers locally. With a configured provider,
  // finish, decline, continue and clarify are distinct decisions made by DeepSeek.
  const offline = plan.provider === 'local';
  const askedAnythingElse =
    offline &&
    (lastTurn?.bagAction?.type === 'add' ||
      /would you like (?:anything|something) else\?$/i.test(
        lastTurn?.text || '',
      ));
  if (
    plan.intent === 'finish' ||
    (plan.intent === 'decline' && askedAnythingElse)
  ) {
    return bagItems.length
      ? {
          reply: 'Here’s your bag to review. Confirm when you’re ready.',
          bagAction: { type: 'review' },
        }
      : {
          reply: 'Your bag is empty. I’m here if you’d like to pick something.',
        };
  }
  if (plan.intent === 'decline') {
    return {
      reply: 'Of course. Just let me know if you’d like something different.',
    };
  }
  if (plan.intent === 'continue')
    return { reply: 'What else would you like?', awaitingSelection: true };
  if (plan.intent === 'clarify') return askForDish(cards, menu);
  if (!offline) {
    const selection = plan.selection;
    const dish = modelDish(selection, {
      menu,
      text,
      lastTurn,
      cards,
      bagItems,
    });
    if (!dish) return askForDish(cards, menu);
    return validateAdd({
      menu,
      dish,
      quantity: selection.quantity,
      bagItems,
      state,
      context,
      simplyAccepting:
        selection.source === 'offer' &&
        selection.additional !== true &&
        selection.quantity === 1,
    });
  }
  const words = norm(text);
  if (
    /\b(?:if|unless|without|except|hold|remove|instead of|maybe|might|wouldnt|dont|no|not|allergic|allergy|under|below|at most|less than|up to)\b/.test(
      words,
    ) ||
    (/\b(?:is|does|would|what|how)\b/.test(words) &&
      text.includes('?') &&
      !/^(?:can|could|would) you (?:please )?(?:add|put)\b/.test(words))
  ) {
    return {
      reply:
        'Let’s check that first. What should I keep in mind before adding the dish?',
    };
  }
  const positions = [
    ...words.matchAll(
      /\b(first|second|third|last)\b|\b(?:number|option|card|dish) ([1-3])\b/g,
    ),
  ];
  const names = menu.filter(
    (d) => containsTerm(words, d.name) || containsTerm(words, d.id),
  );
  if (
    positions.length > 1 ||
    names.length > 1 ||
    (/\b(?:and|plus|along with|as well as|either|or)\b/.test(words) &&
      !refersToOffer(text))
  )
    return {
      reply: 'Which single dish would you like me to add first?',
      awaitingSelection: true,
    };
  const [position] = positions;
  const wantsMore = /\b(?:another|one more|one extra)\b/.test(words);
  let acceptsOffer = false;
  let chosenId = names[0]?.id;
  if (position) {
    const n = position[2]
      ? Number(position[2]) - 1
      : position[1] === 'last'
        ? cards.length - 1
        : ['first', 'second', 'third'].indexOf(position[1]);
    chosenId = !chosenId || chosenId === cards[n] ? cards[n] : null;
  } else if (!chosenId) {
    // An abbreviated name must resolve uniquely in the menu; trust neither
    // the first card nor an inferred model ID as evidence of that choice.
    const titleWords = new Set(
      menu
        .flatMap((d) => norm(d.name).split(' '))
        .filter((w) => w.length >= 3 && !['with', 'and', 'the'].includes(w)),
    );
    const namedWords = words.split(' ').filter((w) => titleWords.has(w));
    const partial = namedWords.length
      ? menu.filter((d) => namedWords.every((w) => containsTerm(d.name, w)))
      : [];
    if (namedWords.length) {
      const visible = partial.filter((d) => cards.includes(d.id));
      chosenId =
        partial.length === 1
          ? partial[0].id
          : visible.length === 1
            ? visible[0].id
            : null;
    } else if (
      lastTurn?.awaitingSelection &&
      /^how many servings of /i.test(lastTurn.text || '') &&
      requestedQuantity(text, null)
    ) {
      chosenId = menu.find((d) => containsTerm(lastTurn.text, d.name))?.id;
    } else if (wantsMore && askedAnythingElse) {
      chosenId =
        lastTurn.bagAction?.dishId ??
        menu.find(
          (d) =>
            containsTerm(lastTurn.text, d.name) &&
            bagItems.some((i) => i.dishId === d.id),
        )?.id;
    } else if (refersToOffer(text) || wantsMore) {
      if (askedAnythingElse || lastTurn?.bagAction?.type === 'review')
        return { reply: 'What else would you like?', awaitingSelection: true };
      acceptsOffer = true;
      chosenId = focalOffer(lastTurn, menu);
      if (
        !chosenId &&
        lastTurn?.dishIds?.length === 1 &&
        /\b(?:have|take|add|order|do it)\b/.test(words)
      )
        chosenId = lastTurn.dishIds[0];
    }
  }
  const dish = menu.find((d) => d.id === chosenId);
  if (!dish) return askForDish(cards, menu);
  const quantity = requestedQuantity(text);
  return validateAdd({
    menu,
    dish,
    quantity,
    bagItems,
    state,
    context,
    simplyAccepting:
      acceptsOffer &&
      !wantsMore &&
      requestedQuantity(text, null) === null &&
      quantity === 1,
  });
}
function eligibleForOrder(dish, effective) {
  return (
    hardMatch(dish, effective) &&
    !(last(effective, 'spice')?.value === 'mild' && dish.spice > 1)
  );
}
function validateAdd({
  menu,
  dish,
  quantity,
  bagItems,
  state,
  context,
  simplyAccepting,
}) {
  const effective = contextualRules(
    state.preferences,
    state.constraints,
    context,
    menu,
  ).effective;
  if (!eligibleForOrder(dish, effective))
    return {
      reply:
        dish.name +
        ' doesn’t fit your current preferences or limits. Would you like another option?',
    };
  const current = bagItems.find((i) => i.dishId === dish.id)?.quantity || 0;
  if (simplyAccepting && current)
    return {
      reply:
        dish.name + ' is already in your bag. Would you like anything else?',
      awaitingSelection: true,
    };
  if (!Number.isInteger(quantity) || quantity < 1 || quantity + current > 20)
    return {
      awaitingSelection: current < 20,
      reply:
        current >= 20
          ? 'Your bag already has 20 servings of ' +
            dish.name +
            '. Would you like something else?'
          : 'How many servings of ' +
            dish.name +
            ' would you like? There’s room for ' +
            (20 - current) +
            ' in your bag.',
    };
  return {
    reply:
      quantity === 1
        ? 'I’ve added ' +
          dish.name +
          ' to your bag. Would you like anything else?'
        : 'I’ve added ' +
          quantity +
          ' servings of ' +
          dish.name +
          ' to your bag. Would you like anything else?',
    bagAction: { type: 'add', dishId: dish.id, quantity },
  };
}
function modelContext(input) {
  const { messages = [], menu, preferences, constraints, context = {} } = input;
  const lastTurn = messages.findLast(
    (m) => m.role === 'assistant' && !m.displayOnly,
  );
  const current = contextualRules(
    preferences,
    constraints,
    context,
    menu,
  ).effective;
  const ranked = recommend(input);
  return {
    activeOfferId: focalOffer(lastTurn, menu),
    displayedDishIds:
      messages.findLast((m) => m.role === 'assistant' && m.dishIds?.length)
        ?.dishIds || [],
    eligibleDishIds: menu
      .filter((dish) => eligibleForOrder(dish, current))
      .map((dish) => dish.id),
    recentConfirmedOrders: (input.orders || []).slice(0, 12).map((order, i) => ({
      orderNumber: i + 1, context: order.context, createdAt: order.createdAt,
      items: order.items?.map(({dishId, quantity}) => ({dishId, quantity})),
    })),
    previousMeal: ranked.previousMeal,
    rankedCandidates: ranked.dishIds,
    tasteMemory: ranked.insights,
  };
}
export async function converse(input) {
  const {
    menu,
    context = {},
    text = '',
    messages = [],
    orders = [],
    preferences = {},
    constraints = {},
    apiKey,
    bagItems = [],
  } = input;
  function eligibleWith(state) {
    const rules = contextualRules(state.preferences, state.constraints, context, menu).effective;
    return (dish) => eligibleForOrder(dish, rules);
  }
  const plan = await parseConversation({
    apiKey,
    text,
    messages,
    menu,
    context,
    preferences,
    constraints,
    bagItems,
    checkProposal: (candidate) => {
      if (candidate.actions.some((a) => a.scope === 'saved'))
        return 'A shared meal uses session rules. Apply the guests’ restrictions only for this order.';
      const state = updateRules(preferences, constraints, candidate.actions, false);
      return checkGroup(candidate.proposal, menu, eligibleWith(state));
    },
    ordering: apiKey ? modelContext(input) : undefined,
    conversation: input.conversation,
  });
  const bagTurn = [
    'accept',
    'decline',
    'finish',
    'continue',
    'clarify',
  ].includes(plan.intent);
  if (plan.intent === 'group_menu') {
    plan.actions = plan.actions.filter((a) => a.scope === 'session');
  }
  const state = updateRules(
    preferences,
    constraints,
    plan.actions,
    plan.provider === 'local',
  );
  const menuQuestion =
    plan.provider === 'deepseek' &&
    [
      'recommend',
      'alternatives',
      'details',
      'compare',
      'explain',
      'recall',
    ].includes(plan.intent);
  const conversation = {
    ...input.conversation,
    brief: plan.brief ?? input.conversation?.brief ?? null,
  };
  const daypart = mealConversation[context.slot] ?? mealConversation.lunch;
  const occasion = [context.day, daypart.occasion].filter(Boolean).join(' ');
  // Moving on is a model decision grounded in the cards this diner actually
  // saw. A fact question can still discuss any dish, including a former pick.
  const shown = new Set(
    messages
      .filter((m) => m.role === 'assistant')
      .flatMap((m) => m.dishIds ?? []),
  );
  plan.dismissedDishIds = plan.dismissedDishIds.filter((id) => shown.has(id));
  const exclude =
    plan.intent === 'alternatives' && !plan.dismissedDishIds.length
      ? shown
      : new Set(plan.dismissedDishIds);
  const discoveryContext = plan.openMealSlot
    ? { ...context, slot: plan.openMealSlot }
    : context;
  const info = rank(
    {
      menu,
      orders,
      context: discoveryContext,
      now: input.now,
      consumedTreat: input.consumedTreat,
      ...state,
    },
    {
      focus: menuQuestion ? [] : plan.focus,
      topic: plan.topic,
      exclude,
      fullMenu: menuQuestion,
    },
  );
  let picks = info.dishIds.map((id) => menu.find((d) => d.id === id));
  const changes = plan.actions.filter((a) => a.scope === 'saved');
  let reply,
    offerDishId = null,
    bagAction = null,
    awaitingSelection = false;
  let reasons = info.reasons;
  let groupProposal = input.conversation?.groupProposal ?? null;
  if (plan.intent === 'group_menu') {
    const {partySize, categories = [], items} = plan.proposal;
    groupProposal = {partySize, categories, items: items.map(({dishId, quantity, course}) => ({dishId, quantity, course}))};
    picks = groupProposal.items.map((item) => menu.find((dish) => dish.id === item.dishId));
    const limits = state.constraints.rules.filter((r) => current(r, context) && ['avoid', 'allergen'].includes(r.field));
    reply = describeGroup(groupProposal, menu, limits.map((r) => r.value));
  } else if (plan.intent === 'edit_bag' || plan.intent === 'accept_group') {
    picks = [];
    const edits = plan.intent === 'accept_group'
      ? groupProposal?.items.map(({dishId, quantity}) => ({op: 'add', dishId, quantity}))
      : plan.edits;
    const result = editBag(edits, bagItems, menu, eligibleWith(state));
    reply = result.reply;
    bagAction = result.bagAction ?? null;
  } else if (plan.intent === 'bag_question') {
    picks = [];
    reply = plan.question || 'Which items would you like to change?';
  } else if (plan.intent === 'calories') {
    picks = [];
    reply = calorieReply(plan.calorieQuery, menu, bagItems, orders.filter((order) => !order.recallOnly));
  } else if (menuQuestion) {
    const { effective } = contextualRules(
      state.preferences,
      state.constraints,
      discoveryContext,
      menu,
    );
    let eligible = picks;
    if (
      plan.topic === 'cheapest' &&
      ['recommend', 'alternatives'].includes(plan.intent) &&
      !effective.some((r) => r.field === 'want' && r.match === 'semantic')
    ) {
      const options = plan.focus.length
        ? picks.filter((d) => plan.focus.includes(d.id))
        : picks;
      const inSlot = options.filter((d) => d.slots.includes(context.slot));
      const candidates = inSlot.length ? inSlot : options;
      const lowest = Math.min(...candidates.map((d) => d.price));
      eligible = candidates.filter((d) => d.price === lowest);
    }
    if (plan.openMealSlot) {
      eligible = eligible.filter((d) => info.mealDishIds.includes(d.id));
    }
    const answer = await answerMenuQuestion({
      apiKey,
      text,
      messages,
      context: discoveryContext,
      conversation,
      plan,
      menu,
      eligible,
      info,
      bagItems,
      rules: effective,
    });
    reply = answer.reply;
    picks = answer.picks;
    offerDishId = answer.offerDishId;
    reasons = { ...reasons, ...answer.reasons };
  } else if (bagTurn) {
    picks = [];
    const response = respondToBag({
      plan,
      text,
      messages,
      menu,
      bagItems,
      state,
      context,
    });
    reply = response.reply;
    bagAction = response.bagAction ?? null;
    awaitingSelection = response.awaitingSelection ?? false;
  } else if (plan.intent === 'greeting') {
    // Give the diner space to answer. Two appropriate examples are enough for a hello.
    picks = picks
      .filter((dish) => info.mealDishIds.includes(dish.id))
      .slice(0, 2);
    const question = (
      plan.invitation || 'What sounds good for {occasion}?'
    ).replace('{occasion}', occasion);
    const repeat = picks.find((dish) => dish.id === info.repeatDishId);
    if (repeat) {
      offerDishId = repeat.id;
      reply =
        daypart.hello +
        ' You had ' +
        repeat.name +
        ' for your last ' +
        info.previousMeal.occasion +
        '. Would you like it again or try something different?';
    } else reply = daypart.hello + ' ' + question;
  } else if (plan.intent === 'thanks' || plan.intent === 'goodbye') {
    picks = [];
    reply = plan.intent === 'goodbye' ? 'Take care!' : 'You’re welcome!';
  } else if (plan.intent === 'update_memory') {
    picks = [];
    reply = changes.length ? '' : plan.question || 'What would you like me to remember?';
  } else if (plan.intent === 'memory' && plan.receiptContext) {
    picks = [];
    const {day, slot} = plan.receiptContext;
    const receipt = orders.find((order) => order.items?.length &&
      (!day || order.context?.day === day) && (!slot || order.context?.slot === slot));
    const label = [day, slot && mealConversation[slot].occasion].filter(Boolean).join(' ');
    reply = receipt
      ? 'Your last ' + label + ' order included ' + list(receipt.items.map((item) =>
          (item.quantity > 1 ? item.quantity + ' × ' : '') +
          (item.name || menu.find((dish) => dish.id === item.dishId)?.name || item.dishId))) + '.'
      : 'I don’t see a confirmed ' + label + ' order for you yet.';
  } else if (plan.intent === 'memory') {
    picks = [];
    reply = info.insights.length
      ? info.insights.join(' ')
      : 'I’m still getting to know you. Is there anything you usually like for ' +
        occasion +
        '?';
  } else if (['details', 'compare', 'explain'].includes(plan.intent)) {
    const referenced = plan.focus
      .map((id) => menu.find((d) => d.id === id))
      .filter(Boolean);
    if (
      !referenced.length ||
      (plan.intent === 'compare' && referenced.length < 2)
    ) {
      picks = [];
      reply =
        plan.intent === 'compare'
          ? 'Which dishes would you like me to compare?'
          : 'Which dish caught your eye? You can give me its name or say “the first one.”';
    } else if (plan.intent === 'explain') {
      reply = picks.length
        ? picks
            .map((dish) => dish.name + ': ' + info.reasons[dish.id])
            .join(' ')
        : 'Those dishes don’t match the preferences for this order. Would you like me to find a different option?';
    } else {
      reply = referenced.map((d) => detail(d, plan.topic)).join(' ');
      const excluded = referenced.filter(
        (dish) => !info.dishIds.includes(dish.id),
      );
      if (excluded.length)
        reply +=
          ' ' +
          list(excluded.map((d) => d.name)) +
          (excluded.length === 1 ? ' doesn’t' : ' don’t') +
          ' fit the preferences or limits for this order.';
    }
  } else if (plan.intent === 'other') {
    picks = [];
    reply =
      'I’m here to help with the menu. What would you like to find for ' +
      occasion +
      '?';
  } else if (!picks.length) {
    reply = exclude?.size
      ? 'I’ve shown you the options that fit. Would you like to compare any of them?'
      : 'I couldn’t find a dish that fits all your requests. Is there a different dish or price range you’d like me to check?';
  } else {
    const first = picks[0];
    const { effective } = contextualRules(
      state.preferences,
      state.constraints,
      context,
      menu,
    );
    const cap = last(effective, 'budget');
    const diet = last(effective, 'diet');
    if (!first.slots.includes(context.slot)) {
      reply =
        'From the wider menu, ' +
        first.name +
        ' is ' +
        money(first.price) +
        '. ' +
        'We usually suggest it for ' +
        list(first.slots.map((slot) => mealConversation[slot].occasion)) +
        '. ' +
        first.description;
      if (!plan.focus.length && plan.intent !== 'alternatives')
        reply =
          'I couldn’t find a match among the ' +
          daypart.occasion +
          ' dishes. ' +
          reply;
    } else if (plan.topic === 'cheapest') {
      reply =
        'The lowest-priced match is ' +
        first.name +
        ' at ' +
        money(first.price) +
        '.';
    } else if (cap) {
      reply =
        first.name +
        ' is ' +
        money(first.price) +
        (cap.exclusive ? ', under your ' : ', within your ') +
        money(cap.value) +
        ' limit for ' +
        occasion +
        '. ' +
        (diet ? 'It fits your ' + diet.value + ' request.' : first.description);
    } else if (plan.intent === 'alternatives') {
      reply = 'How about ' + first.name + '? ' + first.description;
    } else if (diet) {
      reply =
        'For a ' +
        diet.value +
        ' option, I’d try ' +
        first.name +
        '. ' +
        first.description;
    } else if (
      effective.some((rule) =>
        ['like', 'want', 'spice', 'avoid', 'allergen'].includes(rule.field),
      )
    ) {
      reply =
        'I’d suggest ' +
        first.name +
        ' at ' +
        money(first.price) +
        '. ' +
        (info.reasons[first.id].startsWith('Features ')
          ? first.description
          : info.reasons[first.id]);
    } else {
      reply =
        'For ' +
        occasion +
        ', I’d go with ' +
        first.name +
        '. ' +
        first.description;
    }
    const featured = picks.find((d) =>
      info.reasons[d.id]?.includes('higher-priced option'),
    );
    if (!featured || featured.id === first.id) offerDishId = first.id;
    if (featured && featured.id !== first.id)
      reply +=
        ' If you feel like a treat, ' +
        featured.name +
        ' is ' +
        money(featured.price) +
        '.';
  }
  if (changes.length && plan.intent !== 'memory') {
    const updated = changes
      .filter((a) => a.op === 'set')
      .slice(-2)
      .map((a) => ruleText(a) + (scoped(a) ? ' for ' + scoped(a) : ''));
    const ack = updated.length
      ? 'I’ll remember that ' + list(updated) + '. '
      : 'I’ve updated your saved preferences. ';
    reply = (ack + reply).trim();
  }
  const dishIds = picks.map((dish) => dish.id);
  return {
    ...info,
    ...state,
    insights: discoveryContext.slot === context.slot ? info.insights : recommend({...input, ...state}).insights,
    reply,
    provider: plan.provider,
    brief: conversation.brief,
    groupProposal: bagAction || ['decline', 'finish', 'goodbye', 'alternatives', 'recommend'].includes(plan.intent) ? null : groupProposal,
    offerDishId,
    bagAction,
    awaitingSelection,
    dishIds,
    reasons: Object.fromEntries(dishIds.map((id) => [id, reasons[id]])),
    treatOffer: dishIds.includes(info.treatOffer?.dishId)
      ? info.treatOffer
      : null,
  };
}
