import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog as menu, dishMap } from './menu.mjs';
import { recommend, converse } from './engine.mjs';
import { hasAllergen } from './interpret.mjs';

const lunch = { day: 'Monday', slot: 'lunch' };
const friday = { day: 'Friday', slot: 'dinner' };
const makeOrder = (id, context, quantity = 1) => ({
  items: [{ dishId: id, quantity, unitPrice: dishMap.get(id).price }],
  context,
});
const talk = (text, other = {}) =>
  converse({ menu, context: lunch, text, ...other });

test('cold start prioritizes the selected time range', () => {
  assert.equal(recommend({ menu, context: friday }).dishIds[0], 'shish-tawook');
  assert.equal(
    recommend({ menu, context: { ...lunch, slot: 'breakfast' } }).dishIds[0],
    'shakshuka',
  );
});
test('a stated Friday dinner splurge changes that window only', async () => {
  const { preferences, provider } = await talk(
    'I like to treat myself on Fridays at dinner.',
  );
  assert.equal(provider, 'local');
  assert(
    recommend({ menu, context: friday, preferences }).dishIds.includes(
      'lamb-chops',
    ),
  );
  assert(
    !recommend({
      menu,
      context: { ...friday, day: 'Thursday' },
      preferences,
    }).dishIds.includes('lamb-chops'),
  );
  assert(
    !recommend({
      menu,
      context: { ...friday, slot: 'breakfast' },
      preferences,
    }).dishIds.includes('lamb-chops'),
  );
});
test('a temporary budget strictly filters even a remembered premium night, and resets in a new chat', async () => {
  const { preferences } = await talk(
    'I like to treat myself on Fridays at dinner.',
  );
  const chat = await talk('Under $18 tonight, please.', {
    context: friday,
    preferences,
  });
  assert(chat.dishIds.length > 0);
  assert(chat.dishIds.every((id) => dishMap.get(id).price < 18));
  assert(!chat.preferences.rules.some((r) => r.field === 'budget'));
  assert(
    recommend({
      menu,
      context: friday,
      preferences: chat.preferences,
    }).dishIds.includes('lamb-chops'),
  );
});
test('a saved dietary restriction and allergy intersect with a current price limit', async () => {
  const prior = await talk("I'm vegetarian. I am allergic to sesame.");
  const current = await talk('Up to $12, please.', {
    preferences: prior.preferences,
  });
  assert(current.dishIds.length);
  assert(
    current.dishIds.every((id) => {
      const dish = dishMap.get(id);
      return (
        dish.price <= 12 &&
        dish.tags.includes('vegetarian') &&
        !hasAllergen(dish, 'sesame')
      );
    }),
  );
  assert.equal(
    prior.preferences.rules.filter((r) => r.field === 'allergen').length,
    1,
  );
});
test('an empty match never relaxes budget or allergy constraints', async () => {
  const result = await talk('Under $3 please. I am allergic to sesame.');
  assert.deepEqual(result.dishIds, []);
  assert.match(result.reply, /couldn’t find/);
});
test('persistent mild preference can replace spicy, independently of the last chat', async () => {
  const first = await talk('I love spicy food.');
  const tonight = await talk('Mild tonight.', {
    preferences: first.preferences,
  });
  assert(tonight.dishIds.every((id) => dishMap.get(id).spice <= 1));
  assert.equal(
    tonight.preferences.rules.find((r) => r.field === 'spice').value,
    'spicy',
  );
  const forever = await talk('From now on I prefer mild.', {
    preferences: first.preferences,
  });
  assert.equal(
    forever.preferences.rules.filter((r) => r.field === 'spice').length,
    1,
  );
  assert.equal(
    forever.preferences.rules.find((r) => r.field === 'spice').value,
    'mild',
  );
});
test('previously declared diet can be explicitly removed', async () => {
  const first = await talk("I'm vegetarian.");
  const next = await talk("I'm no longer vegetarian.", {
    preferences: first.preferences,
  });
  assert(!next.preferences.rules.some((r) => r.field === 'diet'));
});
test('history uses confirmed per-dish price and a contextual median robust to a single expensive order', () => {
  const orders = [
    makeOrder('falafel-wrap', lunch, 5),
    makeOrder('falafel-wrap', lunch),
    makeOrder('falafel-wrap', lunch),
    makeOrder('lamb-chops', lunch),
    makeOrder('harissa-salmon', friday),
    makeOrder('harissa-salmon', friday),
    makeOrder('harissa-salmon', friday),
    makeOrder('harissa-salmon', friday),
  ];
  const midday = recommend({ menu, orders, context: lunch });
  const evening = recommend({ menu, orders, context: friday });
  assert.equal(midday.dishIds[0], 'falafel-wrap');
  assert.equal(evening.dishIds[0], 'harissa-salmon');
  assert(
    midday.insights.some(
      (s) => s.includes('4 Monday lunch orders') && s.includes('$11'),
    ),
  );
  assert(
    evening.insights.some(
      (s) => s.includes('4 Friday dinner orders') && s.includes('$27'),
    ),
  );
  assert.deepEqual(
    recommend({ menu, orders: [], context: friday }).insights,
    [],
  );
});
test('one observation cannot create a budget band or a weekly treat rule', () => {
  const { insights } = recommend({
    menu,
    context: friday,
    orders: [makeOrder('lamb-chops', friday)],
  });
  assert.deepEqual(insights, [
    'Your last Friday dinner order included Rosemary Lamb Chops.',
  ]);
});
test('one matching receipt leads a returning diner’s meal even outside catalog time tags', () => {
  const monday = {day: 'Monday', slot: 'dinner'};
  const orders = [makeOrder('harissa-salmon', friday), makeOrder('steak-flatbread', monday)];
  const input = {menu, orders, context: monday};
  const picks = recommend(input);
  assert.equal(picks.dishIds[0], 'steak-flatbread');
  assert.equal(picks.repeatDishId, 'steak-flatbread');
  assert.ok(picks.insights.includes('Your last Monday dinner order included Steak Flatbread.'));
  assert.equal(recommend({...input, context: friday}).repeatDishId, 'harissa-salmon');
  assert.equal(recommend({...input, context: {...monday, slot: 'breakfast'}}).repeatDishId, null);
  assert.equal(recommend({...input, context: {...monday, day: 'Tuesday'}}).previousMeal.occasion, 'dinner');
  const restricted = recommend({...input, preferences: {rules: [{field: 'avoid', value: 'beef'}]}});
  assert.ok(!restricted.dishIds.includes('steak-flatbread'));
});
test('an eligible last breakfast leads the opening cards despite a general chicken preference', () => {
  const breakfast = { day: 'Sunday', slot: 'breakfast' };
  const input = {
    menu,
    context: breakfast,
    orders: [
      makeOrder('chicken-caesar', friday),
      makeOrder('date-pancakes', breakfast),
    ],
    preferences: { rules: [{ field: 'like', value: 'chicken' }] },
  };
  const open = recommend(input);
  assert.equal(open.dishIds[0], 'date-pancakes');
  assert.equal(open.dishIds.length, 3);
  assert.ok(
    open.dishIds.every((id) => dishMap.get(id).slots.includes('breakfast')),
  );
  assert.equal(open.repeatDishId, 'date-pancakes');
  assert.equal(recommend({ ...input, orders: [] }).repeatDishId, null);
  const restricted = recommend({
    ...input,
    constraints: { rules: [{ field: 'budget', value: 11 }] },
  });
  assert.equal(restricted.repeatDishId, null);
  assert.ok(!restricted.dishIds.includes('date-pancakes'));
});
test('nut-family and milk aliases are handled from the catalog ingredients and metadata', () => {
  assert(hasAllergen(dishMap.get('chocolate-tahini-brownie'), 'dairy'));
  assert(hasAllergen(dishMap.get('beet-feta-salad'), 'nuts'));
  assert(!hasAllergen(dishMap.get('lemon-chicken-bowl'), 'nuts'));
});
test('grounded comparison resolves references from the previous recommendation', async () => {
  const res = await talk('What is the price of the second one?', {
    messages: [{ role: 'assistant', dishIds: ['shish-tawook', 'lamb-chops'] }],
  });
  assert.match(res.reply, /Rosemary Lamb Chops costs \$32/);
});
test('model plans are validated and cannot inject unknown dishes, fake prices, or arbitrary rules', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const payload = JSON.parse(JSON.parse(request.body).messages[1].content);
    const plan = {
      intent: 'recommend',
      brief: 'Diner is choosing dinner.',
      topic: 'overview',
      focus: ['free-steak-that-does-not-exist'],
      actions: [
        { op: 'set', field: 'budget', value: -10, scope: 'saved' },
        { op: 'set', field: 'setAdmin', value: true, scope: 'saved' },
      ],
    };
    const answer = {
      reply:
        'How about {dish:lemon-chicken-bowl} for {price:lemon-chicken-bowl}?',
      dishIds: ['lemon-chicken-bowl'],
      offerDishId: 'lemon-chicken-bowl',
    };
    const value = payload.question ? answer : plan;
    return Response.json({
      choices: [{ message: { content: JSON.stringify(value) } }],
    });
  });
  const result = await talk('Dinner please', { apiKey: 'test' });
  assert.equal(result.provider, 'deepseek');
  assert.deepEqual(result.preferences.rules, []);
  assert(result.dishIds.every((id) => dishMap.has(id)));
});
test('configured provider outages are retryable and never guessed locally', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw Error('offline');
  });
  const input = {
    apiKey: 'test',
    messages: [{ role: 'assistant', text: 'Anything else?' }],
    bagItems: [{ dishId: 'shish-tawook', quantity: 1 }],
  };
  for (const text of ['no', 'let us do it', 'under $12']) {
    await assert.rejects(
      talk(text, input),
      (err) => err.status === 503 && /retry/i.test(err.message),
    );
  }
});
test('a typical spending target is a soft preference and can coexist with a premium occasion', async () => {
  const p = await talk('I usually spend around $15 on lunch.');
  assert(
    p.preferences.rules.some(
      (r) => r.field === 'usualBudget' && r.slot === 'lunch',
    ),
  );
  const special = await talk('I want salmon.', { preferences: p.preferences });
  assert(special.dishIds.includes('salmon-grain-bowl'));
});
test('observed weekly treats require repeated evidence on both sides of the comparison', () => {
  const tuesday = { ...friday, day: 'Tuesday' };
  const orders = [
    ...Array.from({ length: 3 }, () => makeOrder('lamb-chops', friday)),
    ...Array.from({ length: 3 }, () => makeOrder('shish-tawook', tuesday)),
  ];
  const repeated = recommend({ menu, orders, context: friday });
  assert(
    repeated.insights.some((text) =>
      text.includes('typically cost more per dish'),
    ),
  );
  assert(repeated.insights.some((text) => text.includes('From the Grill')));
  const isolated = recommend({
    menu,
    orders: orders.slice(2),
    context: friday,
  });
  assert(
    !isolated.insights.some((text) =>
      text.includes('typically cost more per dish'),
    ),
  );
});
test('two clauses with different lifetimes are remembered separately when the provider is offline', async () => {
  const result = await talk('I love spicy food but mild tonight.');
  assert.equal(
    result.preferences.rules.find((r) => r.field === 'spice').value,
    'spicy',
  );
  assert.equal(
    result.constraints.rules.find((r) => r.field === 'spice').value,
    'mild',
  );
  const fresh = await talk('What looks good?', {
    preferences: result.preferences,
  });
  assert(dishMap.get(fresh.dishIds[0]).spice >= 2);
});

import { confirmedTreat, serviceWeek } from './engine.mjs';
const thisWeek = new Date('2026-11-25T11:00:00Z');
test('unscoped once-a-week treats remain available across unconfirmed visits and redeem only on a qualifying purchase', async () => {
  const { preferences } = await talk('I treat myself once a week.');
  assert.deepEqual(
    preferences.rules
      .filter((r) => r.field === 'treat')
      .map((r) => [r.day, r.slot, r.cadence]),
    [[null, null, 'weekly']],
  );
  const state = {
    menu,
    preferences,
    context: friday,
    now: thisWeek,
    orders: [],
  };
  const { treatOffer } = recommend(state);
  assert.deepEqual(treatOffer, {
    dishId: 'lamb-chops',
    weekOf: '2026-11-23',
    day: 'Friday',
    slot: 'dinner',
  });
  assert.deepEqual(recommend(state).treatOffer, treatOffer);
  assert.equal(
    confirmedTreat({
      ...state,
      items: [{ dishId: 'shish-tawook', quantity: 1 }],
    }),
    null,
  );
  const order = makeOrder(treatOffer.dishId, friday);
  order.treat = confirmedTreat({ ...state, items: order.items });
  assert.deepEqual(order.treat, treatOffer);
  const consumed = { ...state, orders: [order] };
  const nextDay = recommend({
    ...consumed,
    context: { day: 'Saturday', slot: 'dinner' },
  });
  assert.equal(nextDay.treatOffer, null);
  assert(!nextDay.dishIds.includes('lamb-chops'));
  assert(
    nextDay.insights.some((text) => text.includes('counted as this week')),
  );
  assert.equal(confirmedTreat({ ...consumed, items: order.items }), null);
  assert.equal(
    recommend({ ...consumed, now: new Date('2026-12-01T10:00:00Z') }).treatOffer
      .dishId,
    'lamb-chops',
  );
});
test('named weekly treats honor the simulated weekday and time, plus a fresh hard limit', async () => {
  const { preferences } = await talk(
    'I treat myself once a week on Friday nights.',
  );
  const state = { menu, preferences, context: friday, now: thisWeek };
  assert.equal(recommend(state).treatOffer?.day, 'Friday');
  assert.equal(
    recommend({ ...state, context: { day: 'Thursday', slot: 'dinner' } })
      .treatOffer,
    null,
  );
  assert.equal(
    recommend({ ...state, context: { day: 'Friday', slot: 'lunch' } })
      .treatOffer,
    null,
  );
  const capped = await talk('Under $12 tonight.', state);
  assert(capped.dishIds.every((id) => dishMap.get(id).price < 12));
  assert.equal(capped.treatOffer, null);
});
test('service week rolls over at Monday midnight in the restaurant time zone', () => {
  assert.equal(serviceWeek('2026-11-29T20:59:59Z'), '2026-11-23');
  assert.equal(serviceWeek('2026-11-29T21:00:00Z'), '2026-11-30');
});

test('a casual hello invites the diner to choose for the selected day and meal', async () => {
  for (const [slot, label] of [
    ['breakfast', 'breakfast'],
    ['lunch', 'lunch'],
    ['afternoon', 'afternoon snack'],
    ['dinner', 'dinner'],
    ['late', 'late-night bite'],
  ]) {
    const r = await talk('Hi there!', { context: { day: 'Saturday', slot } });
    assert.ok(r.reply.includes('Saturday ' + label));
    assert.match(r.reply, /\?$/);
    assert.ok(r.dishIds.length > 0 && r.dishIds.length <= 2);
    assert.ok(r.dishIds.every((id) => dishMap.get(id).slots.includes(slot)));
    assert.deepEqual(r.preferences.rules, []);
    assert.deepEqual(r.constraints.rules, []);
  }
});
test('greetings keep saved restrictions and current budgets, even if no daypart cards fit', async () => {
  const input = {
    context: { day: 'Saturday', slot: 'breakfast' },
    constraints: { rules: [{ field: 'budget', value: 3 }] },
  };
  const r = await talk('hello again', input);
  assert.match(r.reply, /Saturday breakfast\?/);
  assert.deepEqual(r.dishIds, []);
  assert.deepEqual(r.reasons, {});
  const withRequest = await talk('Hey there! What do you have for under $13?', {
    context: input.context,
  });
  assert.ok(
    withRequest.dishIds.length &&
      withRequest.dishIds.every((id) => dishMap.get(id).price < 13),
  );
  assert.doesNotMatch(withRequest.reply, /What sounds good/);
});
test('social acknowledgements, memory-only and unrelated questions have no dish cards', async () => {
  for (const text of [
    'Thanks!',
    'What do you remember about me?',
    'What is the weather in Paris?',
  ]) {
    const r = await talk(text);
    assert.ok(r.reply.length);
    assert.deepEqual(r.dishIds, []);
    assert.deepEqual(r.reasons, {});
  }
});
test('alternatives skip already visible cards and preserve the current constraints', async () => {
  const first = await talk('Under $16, please.');
  const more = await talk('Do you have any other options?', {
    constraints: first.constraints,
    messages: [
      { role: 'assistant', dishIds: first.dishIds, text: first.reply },
    ],
  });
  assert.ok(more.dishIds.length);
  assert.ok(
    more.dishIds.every(
      (id) => !first.dishIds.includes(id) && dishMap.get(id).price < 16,
    ),
  );
});
test('ambiguous follow-ups clarify and plural comparisons refer to the displayed cards', async () => {
  const messages = [
    { role: 'assistant', dishIds: ['shakshuka', 'labneh-toast'] },
  ];
  const vague = await talk('How spicy is it?', { messages });
  assert.match(vague.reply, /Which dish/i);
  assert.deepEqual(vague.dishIds, []);
  const pair = await talk('Compare these for me', { messages });
  assert.deepEqual(new Set(pair.dishIds), new Set(messages[0].dishIds));
  const single = await talk('How spicy is it?', {
    messages: [{ role: 'assistant', dishIds: ['shakshuka'] }],
  });
  assert.match(single.reply, /Skillet Shakshuka.*1 out of 3/);
});
test('the model can phrase a greeting but cannot insert a fabricated price or dish', async (t) => {
  let invitation = 'What are you craving for {occasion}?';
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intent: 'greeting',
                  invitation,
                  actions: [],
                  focus: [],
                }),
              },
            },
          ],
        }),
      ),
  );
  const settings = {
    apiKey: 'test',
    context: { day: 'Sunday', slot: 'dinner' },
  };
  assert.match(
    (await talk('Hi there!', settings)).reply,
    /What are you craving for Sunday dinner\?/,
  );
  invitation = 'Would you like free steak for {occasion}?';
  const unsafe = await talk('Hi there!', settings);
  assert.match(unsafe.reply, /Sunday dinner\?/);
  assert.doesNotMatch(unsafe.reply, /steak|free/i);
});

test('returning grilled-food fans get breakfast starters and breakfast replies on Saturday morning', async () => {
  const { preferences } = await talk('I love grilled dishes');
  const input = {
    menu,
    preferences,
    orders: [makeOrder('shish-tawook', friday)],
    context: { day: 'Saturday', slot: 'breakfast' },
  };
  for (const r of [
    recommend(input),
    await talk('Which dishes would you recommend now?', input),
  ]) {
    assert.ok(r.dishIds.length);
    assert.ok(
      r.dishIds.every((id) => dishMap.get(id).slots.includes('breakfast')),
    );
  }
});
test('an explicit off-time craving gets an accurately identified wider-menu option', async () => {
  const context = { day: 'Saturday', slot: 'breakfast' };
  const r = await talk('I want salmon.', { context });
  assert.ok(
    r.dishIds.length &&
      r.dishIds.every((id) => dishMap.get(id).ingredients.includes('salmon')),
  );
  assert.match(r.reply, /wider menu/i);
  assert.match(r.reply, /couldn’t find a match among the breakfast dishes/i);
  assert.doesNotMatch(r.reply, /For Saturday breakfast, I’d go with/);
  const specific = await talk('What is the price of Rosemary Lamb Chops?', {
    context,
  });
  assert.deepEqual(specific.dishIds, ['lamb-chops']);
  assert.match(specific.reply, /\$32/);
});

test('a price follow-up acknowledges both the requested ceiling and the verified first-pick price', async () => {
  const r = await talk('Keep it under $15 for now.', {
    context: { day: 'Saturday', slot: 'breakfast' },
  });
  const dish = dishMap.get(r.dishIds[0]);
  assert.ok(dish.price < 15);
  assert.ok(r.reply.includes(dish.name + ' is $' + dish.price));
  assert.match(r.reply, /under your \$15 limit/);
});

const assistantTurn = (r) => ({
  role: 'assistant',
  text: r.reply,
  dishIds: r.dishIds,
  offerDishId: r.offerDishId,
  bagAction: r.bagAction,
  awaitingSelection: r.awaitingSelection,
});

test('accepts the named lead recommendation, leaves checkout to the diner, and advances the conversation', async () => {
  const input = { context: friday };
  const offer = await talk('I like chicken.', input);
  assert.equal(offer.offerDishId, 'shish-tawook');
  assert.ok(offer.dishIds.length > 1);
  assert.doesNotMatch(offer.reply, /\. Features /);
  const messages = [assistantTurn(offer)];
  for (const text of [
    'let us do it',
    'Let’s do it here.',
    "That sounds lovely; I'll go with your recommendation.",
  ]) {
    const selected = await talk(text, { ...input, messages });
    assert.deepEqual(selected.bagAction, {
      type: 'add',
      dishId: 'shish-tawook',
      quantity: 1,
    });
    assert.match(selected.reply, /Shish Tawook.*bag.*anything else\?/i);
    assert.deepEqual(selected.dishIds, []);
    assert.equal(selected.offerDishId, null);
  }
  const preselected = {
    ...input,
    messages,
    bagItems: [{ dishId: 'shish-tawook', quantity: 1 }],
  };
  const already = await talk('let us do it', preselected);
  assert.equal(already.bagAction, null);
  assert.match(already.reply, /Shish Tawook is already in your bag/);
  assert.deepEqual((await talk('Add another', preselected)).bagAction, {
    type: 'add',
    dishId: 'shish-tawook',
    quantity: 1,
  });
  assert.equal(
    (await talk('Add two Shish Tawook', preselected)).bagAction?.quantity,
    2,
  );
  assert.deepEqual(
    (
      await talk('No thanks', {
        ...preselected,
        messages: [...messages, assistantTurn(already)],
      })
    ).bagAction,
    { type: 'review' },
  );
  assert.equal(
    (
      await talk('Add another', {
        ...preselected,
        messages: [...messages, assistantTurn(already)],
      })
    ).bagAction?.quantity,
    1,
  );
  assert.equal(
    (await talk('the second one', { ...input, messages })).bagAction?.dishId,
    offer.dishIds[1],
  );
  assert.equal(
    (
      await talk('I generally dislike Shish Tawook.', {
        ...preselected,
        messages: [...messages, assistantTurn(already)],
      })
    ).bagAction,
    null,
  );
  const acceptance = await talk('let us do it', { ...input, messages });
  const continued = {
    ...input,
    bagItems: [{ dishId: 'shish-tawook', quantity: 1 }],
    messages: [...messages, assistantTurn(acceptance)],
  };
  for (const text of ['yes', 'let us do it', 'okay thanks']) {
    const r = await talk(text, continued);
    assert.equal(r.bagAction, null);
    assert.deepEqual(r.dishIds, []);
    if (text === 'yes') assert.match(r.reply, /what else/i);
  }
  for (const text of ['Nothing else', 'no thanks', "That's all, thank you."]) {
    const r = await talk(text, continued);
    assert.deepEqual(r.bagAction, { type: 'review' });
    assert.deepEqual(r.dishIds, []);
    assert.match(r.reply, /review/i);
  }
  assert.equal(
    (await talk("That's all.", { ...continued, bagItems: [] })).bagAction,
    null,
  );
});

test('legacy offers work; neutral cards and ambiguous choices clarify and can be answered by ordinal', async () => {
  const displayed = ['shish-tawook', 'lemon-chicken-bowl', 'chicken-caesar'];
  const legacy = {
    role: 'assistant',
    dishIds: displayed,
    text: 'I’ll remember that you enjoy chicken. I’d suggest Shish Tawook at $18. Features chicken with yogurt.',
  };
  assert.equal(
    (await talk('go for it', { messages: [legacy] })).bagAction?.dishId,
    'shish-tawook',
  );
  const cards = {
    role: 'assistant',
    displayOnly: true,
    dishIds: displayed,
    text: 'The recent dish cards',
  };
  const vague = await talk('let us do it', { messages: [cards] });
  assert.equal(vague.bagAction, null);
  assert.equal(vague.awaitingSelection, true);
  assert.deepEqual(vague.dishIds, []);
  const clarified = await talk('the second one', {
    messages: [cards, assistantTurn(vague)],
  });
  assert.deepEqual(clarified.bagAction, {
    type: 'add',
    dishId: 'lemon-chicken-bowl',
    quantity: 1,
  });
  const offTopic = {
    role: 'assistant',
    text: 'What do you like?',
    offerDishId: null,
    dishIds: [],
  };
  assert.equal(
    (await talk('let us do it', { messages: [legacy, offTopic, cards] }))
      .bagAction,
    null,
  );
  const split = {
    role: 'assistant',
    text: 'I’d suggest Shish Tawook or Chicken Caesar.',
    dishIds: displayed,
  };
  assert.equal(
    (await talk('let us do it', { messages: [split] })).bagAction,
    null,
  );
});

test('explicit choices respect limits, ingredients, quantity and the difference between a request and a question', async () => {
  const offer = await talk('I like chicken.', { context: friday });
  const input = { context: friday, messages: [assistantTurn(offer)] };
  const next = (text) => talk(text, input);
  assert.deepEqual((await next('Can I have that?')).bagAction, {
    type: 'add',
    dishId: offer.offerDishId,
    quantity: 1,
  });
  assert.deepEqual((await next('Add two Shish Tawook')).bagAction, {
    type: 'add',
    dishId: offer.offerDishId,
    quantity: 2,
  });
  assert.equal((await next('Add Shish Tawook at $18')).bagAction?.quantity, 1);
  for (const text of [
    'Do not add it',
    'I’ll take it if the sauce is dairy free',
    'I’ll have Shish Tawook without yogurt',
    'Add the first and second one',
    'I’ll take a cheeseburger',
    'How much is the first one?',
  ]) {
    assert.equal((await next(text)).bagAction, null, text);
  }
  assert.equal(
    (
      await talk('let us do it', {
        ...input,
        preferences: { rules: [{ field: 'allergen', value: 'milk' }] },
      })
    ).bagAction,
    null,
  );
  assert.equal(
    (
      await talk('let us do it', {
        ...input,
        constraints: { rules: [{ field: 'budget', value: 12 }] },
      })
    ).bagAction,
    null,
  );
  assert.equal(
    (
      await talk('let us do it', {
        ...input,
        bagItems: [{ dishId: 'shish-tawook', quantity: 20 }],
      })
    ).bagAction,
    null,
  );
  const count = await next('Add 21 Shish Tawook');
  assert.equal(count.bagAction, null);
  assert.equal(count.awaitingSelection, true);
  assert.equal(
    (
      await talk('two please', {
        ...input,
        messages: [...input.messages, assistantTurn(count)],
      })
    ).bagAction?.quantity,
    2,
  );
});

test('the provider can interpret an indirect acceptance but cannot nominate an unsupported dish or invent an offer', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  intent: 'accept',
                  brief: 'Diner accepted the chicken recommendation.',
                  selection: {
                    source: 'offer',
                    dishId: 'shish-tawook',
                    quantity: 1,
                    additional: false,
                  },
                  focus: [],
                  actions: [],
                }),
              },
            },
          ],
        }),
      ),
  );
  const recommendation = {
    role: 'assistant',
    text: 'How about Shish Tawook?',
    offerDishId: 'shish-tawook',
    dishIds: ['shish-tawook', 'lamb-chops'],
  };
  const input = { apiKey: 'test', messages: [recommendation] };
  assert.equal(
    (await talk('I’m sold on the one you picked.', input)).bagAction?.dishId,
    'shish-tawook',
  );
  assert.equal(
    (
      await talk('I’m sold on the one you picked.', {
        ...input,
        messages: [{ ...recommendation, offerDishId: null }],
      })
    ).bagAction,
    null,
  );
});

test('DeepSeek decides the meaning of a short answer and sends only the selected UI action', async (t) => {
  const messages = [
    {
      role: 'assistant',
      text: 'Would you like anything else?',
      dishIds: [],
      bagAction: { type: 'add', dishId: 'shish-tawook', quantity: 1 },
    },
  ];
  const bagItems = [{ dishId: 'shish-tawook', quantity: 1 }];
  const input = { apiKey: 'test', messages, bagItems };
  let decision;
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const body = JSON.parse(request.body);
    const payload = JSON.parse(body.messages[1].content);
    assert.deepEqual(payload.bagItems, [{...bagItems[0], name: 'Shish Tawook', category: 'From the Grill'}]);
    assert.equal(payload.history.at(-1).text, messages.at(-1).text);
    assert.ok(payload.eligibleDishIds.includes('shish-tawook'));
    assert.ok(payload.rankedCandidates.length);
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              ...decision,
              brief: 'Diner is considering the bag.',
              actions: [],
            }),
          },
        },
      ],
    });
  });
  // Deliberately keep both the text and the transcript fixed: regex rewrites
  // would override these distinct model choices on exactly the same input.
  for (const intent of ['finish', 'decline', 'continue', 'clarify']) {
    decision = { intent };
    const result = await talk('no', input);
    assert.equal(result.provider, 'deepseek');
    assert.deepEqual(
      result.bagAction,
      intent === 'finish' ? { type: 'review' } : null,
    );
    assert.deepEqual(result.dishIds, []);
  }
  decision = { intent: 'finish' };
  assert.equal(
    (await talk('that will feed the whole crew', input)).bagAction.type,
    'review',
  );
});

test('model selections are grounded and validated independently of conversational phrasing', async (t) => {
  const cards = ['shish-tawook', 'lemon-chicken-bowl', 'chicken-caesar'];
  const messages = [
    {
      role: 'assistant',
      dishIds: cards,
      text: 'How about Shish Tawook?',
      offerDishId: cards[0],
    },
  ];
  let selection;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const input = JSON.parse(JSON.parse(options.body).messages.at(-1).content);
    const value = input.dishes
      ? { purpose: 'add', matches: [selection.dishId] }
      : {
          intent: 'accept',
          brief: 'Diner is choosing a dish.',
          selection,
          actions: [],
        };
    return Response.json({
      choices: [{ message: { content: JSON.stringify(value) } }],
    });
  });
  const choose = (
    s,
    opts = {},
    text = 'The plate that caught my eye, please.',
  ) => {
    selection = { quantity: 1, additional: false, ...s };
    return talk(text, { apiKey: 'test', messages, ...opts });
  };
  const card = { source: 'card', position: 2, dishId: cards[1] };
  assert.deepEqual((await choose(card)).bagAction, {
    type: 'add',
    quantity: 1,
    dishId: cards[1],
  });
  assert.equal((await choose({ ...card, dishId: cards[2] })).bagAction, null);
  assert.equal((await choose({ ...card, quantity: -2 })).bagAction, null);
  assert.equal((await choose({ ...card, quantity: 22 })).bagAction, null);
  assert.equal((await choose({ ...card, quantity: 1.5 })).bagAction, null);
  assert.equal(
    (
      await choose(card, {
        constraints: { rules: [{ field: 'budget', value: 5 }] },
      })
    ).bagAction,
    null,
  );
  assert.equal(
    (
      await choose({
        source: 'menu',
        dishId: 'date-pancakes',
        mention: 'Date Pancakes',
      })
    ).bagAction,
    null,
  );
  assert.equal(
    (
      await choose(
        { source: 'menu', dishId: cards[1], mention: 'Lemon Chicken Bowl' },
        {},
        'May I have Lemon Chicken Bowl?',
      )
    ).bagAction.dishId,
    cards[1],
  );
  const bagItems = [{ dishId: cards[0], quantity: 1 }];
  const offer = { source: 'offer', dishId: cards[0] };
  assert.equal((await choose(offer, { bagItems })).bagAction, null);
  assert.equal(
    (await choose({ ...offer, additional: true, quantity: 2 }, { bagItems }))
      .bagAction.quantity,
    2,
  );
  assert.equal((await choose({ ...offer, dishId: cards[1] })).bagAction, null);
  const stale = {
    role: 'assistant',
    text: 'What are you craving?',
    offerDishId: null,
    dishIds: [],
  };
  assert.equal(
    (await choose(offer, { messages: [...messages, stale] })).bagAction,
    null,
  );
});

test('a model-selected visible dish needs neither an ordinal nor an exact-title quotation', async (t) => {
  const cards = ['shakshuka', 'labneh-toast', 'date-pancakes'];
  const offered = {
    role: 'assistant',
    text: 'Try the Skillet Shakshuka. There is also Labneh Toast or Date Pancakes.',
    dishIds: cards,
    offerDishId: 'shakshuka',
  };
  const clarification = {
    role: 'assistant',
    text: 'Which dish would you like me to add — Skillet Shakshuka, Labneh Toast, or Date Pancakes?',
    dishIds: [],
    awaitingSelection: true,
  };
  let selection;
  let matches = ['date-pancakes'];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const input = JSON.parse(JSON.parse(options.body).messages.at(-1).content);
    const value = input.dishes
      ? { purpose: 'add', matches }
      : {
          intent: 'accept',
          brief: 'The diner has chosen Date Pancakes.',
          actions: [],
          selection: { quantity: 1, dishId: 'date-pancakes', ...selection },
        };
    return Response.json({
      choices: [{ message: { content: JSON.stringify(value) } }],
    });
  });
  for (const [text, source, mention, history] of [
    ['i want the pancakes', 'menu', undefined, [offered]],
    ['i want the pancake', 'menu', 'Date Pancakes', [offered]],
    ['the sweet one with syrup', 'card', undefined, [offered]],
    ['pancake', 'card', undefined, [offered, clarification]],
  ]) {
    selection = { source, mention };
    const reply = await talk(text, { apiKey: 'fixture', messages: history });
    assert.deepEqual(reply.bagAction, {
      type: 'add',
      dishId: 'date-pancakes',
      quantity: 1,
    });
    assert.equal(reply.awaitingSelection, false);
  }
  matches = ['labneh-toast', 'date-pancakes'];
  selection = { source: 'card' };
  const ambiguous = await talk('the breakfast one', {
    apiKey: 'fixture',
    messages: [offered],
  });
  assert.equal(ambiguous.bagAction, null);
  assert.equal(ambiguous.awaitingSelection, true);
  matches = ['date-pancakes'];
  selection = { source: 'card', position: 1 };
  assert.equal(
    (await talk('the first one', { apiKey: 'fixture', messages: [offered] }))
      .bagAction,
    null,
  );
});

test('discovery carries the whole guest brief into an eligible full-menu search after an abstract refinement', async (t) => {
  const early =
    'Something light, please. ' + 'Earlier in this conversation. '.repeat(25);
  const messages = [
    { role: 'user', text: early },
    ...Array.from({ length: 8 }, (_, i) => ({
      role: i % 2 ? 'user' : 'assistant',
      text: 'Another menu detail.',
    })),
  ];
  const brief = 'A light lunch under $20 with a substantial protein source.';
  const previous = {
    brief: 'A light lunch for today.',
    earlierTurns: [],
    earlierBriefs: [],
  };
  let plannerSeen = false,
    menuSeen = false;
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const payload = JSON.parse(JSON.parse(request.body).messages[1].content);
    assert.equal(payload.history[0].text, early);
    let value;
    if (payload.question) {
      menuSeen = true;
      assert.ok(payload.eligibleDishIds.length > 3);
      assert.ok(
        payload.eligibleDishIds.includes('shish-tawook'),
        'Dishes outside the daypart remain searchable',
      );
      assert.ok(
        payload.eligibleDishIds.includes('chicken-caesar'),
        'A prior light request cannot lock the search to salads with a light tag',
      );
      assert.ok(
        !payload.eligibleDishIds.includes('harissa-salmon'),
        'Hard price limits stay in force',
      );
      assert.deepEqual(
        payload.rules.filter((r) => r.field === 'want').map((r) => r.match),
        ['semantic', 'semantic'],
      );
      assert.equal(payload.brief, brief);
      value = {
        reply:
          'The {dish:chicken-caesar} has grilled {ingredient:chicken-caesar:chicken}.',
        offerDishId: 'chicken-caesar',
        dishIds: ['chicken-caesar'],
      };
    } else {
      plannerSeen = true;
      assert.equal(payload.conversation.brief, previous.brief);
      value = {
        intent: 'recommend',
        brief,
        actions: [
          {
            op: 'set',
            scope: 'session',
            field: 'want',
            value: 'protein',
            match: 'semantic',
          },
        ],
      };
    }
    return Response.json({
      choices: [{ message: { content: JSON.stringify(value) } }],
    });
  });
  const result = await talk('i want a protain', {
    messages,
    conversation: previous,
    apiKey: 'test',
    constraints: {
      rules: [
        { field: 'want', value: 'light' },
        { field: 'budget', value: 20, exclusive: true },
      ],
    },
  });
  assert.ok(plannerSeen && menuSeen);
  assert.equal(result.brief, brief);
  assert.deepEqual(result.dishIds, ['chicken-caesar']);
  assert.match(result.reply, /chicken/i);
  assert.deepEqual(result.preferences.rules, []);
});

test('a contradictory profile edit is resolved before publishing or losing a durable request', async (t) => {
  const changes = [
    { op: 'set', scope: 'saved', field: 'diet', value: 'vegetarian' },
  ];
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const payload = JSON.parse(JSON.parse(request.body).messages[1].content);
    attempts++;
    if (attempts === 2) assert.ok(payload.correction);
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify(
              attempts === 1
                ? { intent: 'other', actions: changes }
                : {
                    intent: 'update_memory',
                    actions: changes,
                    brief: 'Follows a vegetarian diet.',
                  },
            ),
          },
        },
      ],
    });
  });
  const reply = await talk('I am vegetarian. Please remember that.', {
    apiKey: 'test',
  });
  assert.equal(attempts, 2);
  assert.equal(reply.preferences.rules[0].value, 'vegetarian');
  assert.equal(reply.brief, 'Follows a vegetarian diet.');
  assert.deepEqual(reply.dishIds, []);
});

test('a correction after a detail turn sets aside the rejected offer while a question or revisit keeps it available', async (t) => {
  const messages = [
    { role: 'user', text: 'A dinner with protein.' },
    {
      role: 'assistant',
      text: 'Try Shish Tawook.',
      dishIds: ['shish-tawook', 'chicken-caesar'],
      offerDishId: 'shish-tawook',
    },
    { role: 'user', text: 'Where is the protein?' },
    {
      role: 'assistant',
      text: 'The grilled chicken in Shish Tawook.',
      dishIds: [],
      offerDishId: null,
    },
  ];
  let decision, checked;
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const payload = JSON.parse(JSON.parse(request.body).messages[1].content);
    let value = decision;
    if (payload.question) {
      checked = payload.eligibleDishIds;
      const id = checked[0];
      value = {
        reply: 'We have {dish:' + id + '}.',
        dishIds: [id],
        offerDishId: id,
      };
    }
    return Response.json({
      choices: [{ message: { content: JSON.stringify(value) } }],
    });
  });
  const inspect = async (text, intent, dismissedDishIds) => {
    decision = {
      intent,
      dismissedDishIds,
      brief: 'The guest wants a substantial dinner.',
      actions: [],
    };
    await talk(text, { messages, apiKey: 'test', context: friday });
    return checked;
  };
  // A hallucinated rejection of a dish the diner never saw is ignored.
  const corrected = await inspect(
    'That still isn’t the dinner I had in mind.',
    'recommend',
    ['shish-tawook', 'harissa-salmon'],
  );
  assert.ok(!corrected.includes('shish-tawook'));
  assert.ok(
    corrected.includes('harissa-salmon') &&
      corrected.includes('chicken-caesar'),
  );
  const others = await inspect('What else can I get?', 'alternatives', []);
  assert.ok(
    !others.includes('chicken-caesar') && !others.includes('shish-tawook'),
  );
  const facts = await inspect('What was in the chicken dish?', 'details', [
    'shish-tawook',
  ]);
  assert.ok(facts.includes('shish-tawook'));
  const revisit = await inspect(
    'Show me your original chicken suggestion again.',
    'recommend',
    [],
  );
  assert.ok(revisit.includes('shish-tawook'));
});
