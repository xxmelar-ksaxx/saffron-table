import assert from 'node:assert/strict';
import {test} from 'node:test';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {MongoClient} from 'mongodb';
import {config} from '../server/config.mjs';
import {createApp} from '../server/app.mjs';

// Run against the configured deployment in unique short-lived test collections.
export async function fixture({
  deepseek = false,
  apiKey = deepseek ? config.apiKey : null,
} = {}) {
  const mongo = new MongoClient(config.uri, {serverSelectionTimeoutMS: 8000});
  await mongo.connect();
  const database = mongo.db(config.database),
    prefix = 'qa_' + randomUUID().replaceAll('-', '') + '_';
  const collections = new Set();
  const isolated = {
    collection(name) {
      const scoped = prefix + name;
      collections.add(scoped);
      return database.collection(scoped);
    },
    command: (cmd) => database.command(cmd),
  };
  let server;
  async function close() {
    if (server) await new Promise((resolve) => server.close(resolve));
    try {
      for (const name of collections) {
        try {
          await database.collection(name).drop();
        } catch (e) {
          if (e.code !== 26) throw e;
        }
      }
    } finally {
      await mongo.close();
    }
  }
  try {
    const app = await createApp({
      db: isolated,
      config: {...config, apiKey},
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return {
      url: 'http://127.0.0.1:' + server.address().port,
      db: isolated,
      close,
    };
  } catch (e) {
    await close();
    throw e;
  }
}
function browser(base) {
  let cookie = '';
  return async (path, data) => {
    const res = await fetch(base + '/api/' + path, {
      method: data ? 'POST' : 'GET',
      headers: {'content-type': 'application/json', cookie},
      body: data ? JSON.stringify(data) : undefined,
    });
    if (res.headers.has('set-cookie'))
      cookie = res.headers.get('set-cookie').split(';')[0];
    return {status: res.status, ...(await res.json())};
  };
}
async function seedChat(
  db,
  email,
  context,
  {messages, constraints = {}, preferences},
) {
  const chat = {
    contextKey: context.day + '/' + context.slot,
    orderAnchor: null,
    constraints,
    messages: messages.map((message) => ({
      ...message,
      context,
      orderAnchor: null,
    })),
  };
  const update = preferences ? {chat, preferences} : {chat};
  await db.collection('saffron_diners').updateOne({_id: email}, {$set: update});
}
if (process.env.RUN_API_INTEGRATION === '1')
  test('MongoDB end-to-end: identity, scoped memory, order retries, isolation and admin totals', async (t) => {
    const f = await fixture({deepseek: process.env.CHECK_DEEPSEEK === '1'});
    t.after(f.close);
    const a = browser(f.url),
      b = browser(f.url),
      admin = browser(f.url);
    const context = {day: 'Friday', slot: 'dinner'},
      other = {day: 'Tuesday', slot: 'lunch'};
    assert.equal((await a('orders')).status, 401);
    const email = 'diner-one@example.test';
    assert.deepEqual(await a('login', {email}), {status: 200, needsName: true});
    assert.equal((await a('me')).user, null);
    assert.equal(await f.db.collection('saffron_diners').countDocuments({_id: email}), 0);
    assert.equal((await a('login', {email, name: '   '})).status, 400);
    assert.equal(
      (await a('login', {name: 'Ava', email: email.toUpperCase()})).user.email,
      email,
    );
    assert.equal((await a('admin')).status, 403);
    const initial = await a('recommend', {context});
    const catalog = (await a('menu')).menu;
    const first = catalog.find((d) => d.id === initial.dishIds[0]);
    const details = await a('chat', {
      context,
      text: 'What ingredients are in the first dish you showed me?',
    });
    assert.ok(
      details.reply.includes(first.name) &&
        details.reply.includes(first.ingredients[0]),
    );
    // The thread still shows the original dish when the diner changes the time
    // picker. "The first one" refers to those cards, not a freshly ranked list.
    const followup = await a('chat', {
      context: other,
      displayedDishIds: details.dishIds,
      text: 'How much is the first one?',
    });
    assert.equal(followup.status, 200);
    assert.ok(followup.reply.includes(first.name));
    assert.ok(followup.reply.includes('$' + first.price));
    const saved = (await a('chat')).messages.at(-1);
    assert.deepEqual(saved.dishIds, followup.dishIds);
    assert.deepEqual(saved.context, other);
    await a('chat/new', {});
    const payload = {
      context,
      requestId: randomUUID(),
      items: [{dishId: 'lamb-chops', quantity: 2, unitPrice: 0}],
    };
    const [x, y] = await Promise.all([
      a('orders', payload),
      a('orders', payload),
    ]);
    assert.deepEqual([x.status, y.status].sort(), [200, 201]);
    assert.equal(x.order.total, 64);
    assert.equal(x.order.id, y.order.id);
    assert.equal(
      (
        await a('orders', {
          ...payload,
          items: [{dishId: 'hummus', quantity: 1}],
        })
      ).status,
      409,
    );
    await a('orders', {...payload, requestId: randomUUID()});
    for (let i = 0; i < 3; i++)
      await a('orders', {
        context: other,
        requestId: randomUUID(),
        items: [{dishId: 'falafel-wrap', quantity: 1}],
      });
    const dinner = await a('recommend', {context}),
      lunch = await a('recommend', {context: other});
    assert.ok(dinner.memorySummary.some((s) => s.includes('$32')));
    assert.ok(lunch.memorySummary.some((s) => s.includes('$11')));
    assert.notDeepEqual(dinner.dishIds, lunch.dishIds);
    const response = await a('chat', {
      context,
      text: 'I am vegetarian. Please remember that.',
    });
    assert.equal(response.status, 200);
    if (process.env.CHECK_DEEPSEEK === '1')
      assert.equal(response.provider, 'deepseek');
    await a('chat/new', {});
    const {menu} = await a('menu');
    const fresh = await a('recommend', {context});
    assert.ok(fresh.memorySummary.some((s) => /vegetarian/i.test(s)));
    assert.ok(
      fresh.dishIds.length &&
        fresh.dishIds.every((id) =>
          menu.find((d) => d.id === id).tags.includes('vegetarian'),
        ),
    );
    await a('logout', {});
    assert.equal((await a('orders')).status, 401);
    await b('login', {name: 'Ben', email: 'diner-two@example.test'});
    assert.deepEqual((await b('orders')).orders, []);
    assert.deepEqual((await b('recommend', {context})).memorySummary, []);
    assert.equal((await a('login', {email: email.toUpperCase()})).user.name, 'Ava');
    assert.equal((await a('login', {email, name: 'Ali'})).user.name, 'Ava');
    assert.equal((await a('me')).user.name, 'Ava');
    assert.equal((await a('orders')).orders.length, 5);
    await admin('login', {name: 'Admin', email: 'admin@email.com'});
    const totals = await admin('admin');
    assert.equal(totals.orderCount, 5);
    assert.equal(totals.revenue, 161);
    assert.equal(totals.topDishes[0].dishId, 'lamb-chops');
  });

if (process.env.RUN_API_INTEGRATION === '1')
  test('concurrent weekly treats, expiry of one-order limits and history-based suppression', async (t) => {
    const f = await fixture();
    t.after(f.close);
    const diner = browser(f.url),
      context = {day: 'Friday', slot: 'dinner'};
    await diner('login', {name: 'Taylor', email: 'taylor@example.test'});
    const special = await diner('chat', {
      context,
      text: 'I like to treat myself once a week on Friday nights.',
    });
    assert.equal(special.status, 200);
    const upgrade = special.dishIds.find((id) =>
      /higher-priced/.test(special.reasons[id]),
    );
    assert.ok(upgrade, 'Should offer a weekly premium pick');
    const place = () =>
      diner('orders', {
        context,
        items: [{dishId: upgrade, quantity: 1}],
        requestId: randomUUID(),
      });
    const responses = await Promise.all([place(), place()]);
    assert.ok(responses.every((x) => x.status === 201));
    assert.equal(responses.filter((x) => x.order.treat).length, 1);
    const after = await diner('recommend', {context});
    assert.ok(
      !Object.values(after.reasons).some((s) => s.includes('higher-priced')),
    );
    const limited = await diner('chat', {
      context,
      text: 'Keep it under $10 tonight.',
    });
    const {menu} = await diner('menu');
    assert.ok(
      limited.dishIds.length &&
        limited.dishIds.every((id) => menu.find((d) => d.id === id).price < 10),
    );
    await diner('orders', {
      context,
      items: [{dishId: limited.dishIds[0], quantity: 1}],
      requestId: randomUUID(),
    });
    const nextOrder = await diner('recommend', {context});
    assert.ok(
      nextOrder.dishIds.some((id) => menu.find((d) => d.id === id).price >= 10),
    );
  });

if (
  process.env.RUN_API_INTEGRATION === '1' &&
  process.env.CHECK_DEEPSEEK === '1'
)
  test('live dish selection resolves shorthand against the options and the preceding question', async (t) => {
    const f = await fixture({deepseek: true});
    t.after(f.close);
    const breakfast = {
      context: {day: 'Sunday', slot: 'breakfast'},
      preferences: {rules: [{field: 'like', value: 'chicken'}]},
      user: 'show me the options',
      assistant:
        "Here are the breakfast options: Skillet Shakshuka, Labneh Toast, and Date Pancakes. Since you enjoy chicken, I'd point you to the Skillet Shakshuka for a savory, eggy start — the chicken dishes on the menu are lunch and dinner plates.",
      dishIds: ['shakshuka', 'labneh-toast', 'date-pancakes'],
      offerDishId: 'shakshuka',
    };

    // Seed a prior exchange so all cases see precisely the referenced cards,
    // regardless of which dishes a fresh live recommendation would rank first.
    async function replyTo(prior, text) {
      const diner = browser(f.url);
      const email = randomUUID() + '@example.test';
      assert.equal((await diner('login', {name: 'Guest', email})).status, 200);
      const {context, dishIds, offerDishId} = prior;
      await seedChat(f.db, email, context, {
        preferences: prior.preferences,
        messages: [
          {role: 'user', text: prior.user},
          {role: 'assistant', text: prior.assistant, dishIds, offerDishId},
        ],
      });
      const result = await diner('chat', {
        text,
        context,
        displayedDishIds: dishIds,
        bagItems: [],
        expectedEmail: email,
        requestId: randomUUID(),
      });
      assert.equal(result.status, 200, result.error);
      assert.equal(result.provider, 'deepseek');
      assert.deepEqual((await diner('orders')).orders, []);
      return result;
    }

    await t.test(
      'pancakes selects Date Pancakes despite a different primary offer',
      async () => {
        const chosen = await replyTo(breakfast, 'i want the pancakes');
        assert.deepEqual(
          chosen.bagAction,
          {type: 'add', dishId: 'date-pancakes', quantity: 1},
          chosen.reply,
        );
        assert.match(chosen.reply, /Date Pancakes/i);
        assert.deepEqual(chosen.dishIds, []);
        assert.equal(chosen.awaitingSelection, false);
      },
    );

    await t.test(
      'a distinctive ingredient description selects the other breakfast card',
      async () => {
        const chosen = await replyTo(
          breakfast,
          "I'll have the one with mint and cucumber, please.",
        );
        assert.deepEqual(
          chosen.bagAction,
          {type: 'add', dishId: 'labneh-toast', quantity: 1},
          chosen.reply,
        );
        assert.deepEqual(chosen.dishIds, []);
      },
    );

    await t.test(
      'a shorthand that fits two visible dishes asks which one',
      async () => {
        const clarification = await replyTo(
          {
            context: {day: 'Saturday', slot: 'lunch'},
            user: 'What chicken dishes do you have?',
            assistant:
              'There’s the Lemon Chicken Bowl and the Chicken Caesar. Which would you like?',
            dishIds: ['lemon-chicken-bowl', 'chicken-caesar'],
            offerDishId: null,
          },
          "I'll have the chicken one.",
        );
        assert.equal(clarification.bagAction, null, clarification.reply);
        assert.equal(clarification.awaitingSelection, true);
        assert.match(clarification.reply, /Lemon Chicken Bowl/i);
        assert.match(clarification.reply, /Chicken Caesar/i);
      },
    );

    await t.test(
      'answering which dish to describe keeps the bag untouched',
      async () => {
        const details = await replyTo(
          {
            ...breakfast,
            user: "I'm just browsing. Please tell me about the ingredients without adding anything.",
            assistant:
              'Which breakfast dish would you like me to describe: Skillet Shakshuka, Labneh Toast, or Date Pancakes?',
            offerDishId: null,
          },
          'i want the pancakes',
        );
        assert.equal(details.bagAction, null, details.reply);
        assert.match(details.reply, /Date Pancakes/i);
        assert.match(details.reply, /syrup|yogurt|flour/i);
      },
    );
  });

if (process.env.RUN_API_INTEGRATION === '1')
  test('a conversational selection is idempotent, personal, and remains separate from checkout', async (t) => {
    const f = await fixture({deepseek: process.env.CHECK_DEEPSEEK === '1'});
    t.after(f.close);
    const diner = browser(f.url),
      email = 'diner-choice@example.test';
    const context = {day: 'Friday', slot: 'dinner'};
    const send = (text, extra = {}) =>
      diner('chat', {
        context,
        text,
        bagItems: [],
        requestId: randomUUID(),
        expectedEmail: email,
        ...extra,
      });
    await diner('login', {name: 'Avery', email});
    const offer = await send('I like chicken. Which one would you suggest?');
    assert.equal(offer.status, 200);
    assert.ok(offer.offerDishId && offer.dishIds.includes(offer.offerDishId));
    const requestId = randomUUID();
    const acceptance = {requestId, displayedDishIds: offer.dishIds};
    const [a, b] = await Promise.all([
      send('let us do it', acceptance),
      send('let us do it', acceptance),
    ]);
    assert.equal(a.status, 200);
    assert.deepEqual(a, b);
    assert.deepEqual(a.bagAction, {
      type: 'add',
      dishId: offer.offerDishId,
      quantity: 1,
    });
    assert.deepEqual(a.dishIds, []);
    assert.equal((await diner('chat')).messages.length, 4);
    assert.deepEqual((await diner('orders')).orders, []);
    const different = await send('something else', acceptance);
    assert.equal(different.status, 409);
    assert.equal(
      (await send('yes', {expectedEmail: 'other@example.test'})).status,
      409,
    );
    const bagItems = [{dishId: offer.offerDishId, quantity: 1}];
    const wrongAccountOrder = await diner('orders', {
      context,
      items: bagItems,
      requestId: randomUUID(),
      expectedEmail: 'other@example.test',
    });
    assert.equal(wrongAccountOrder.status, 409);
    const review = await send('no', {bagItems});
    assert.equal(review.bagAction?.type, 'review');
    assert.deepEqual(review.dishIds, []);
    if (process.env.CHECK_DEEPSEEK === '1')
      assert.equal(review.provider, 'deepseek');
    assert.equal(
      (await diner('chat')).messages.at(-1).bagAction.type,
      'review',
    );
    assert.deepEqual((await diner('orders')).orders, []);
    await diner('chat/new', {});
    assert.equal((await send('let us do it', acceptance)).status, 409);
    assert.deepEqual((await diner('chat')).messages, []);

    // The same diner still has the same bag, but is now declining a new
    // recommendation. A refusal on this turn must leave checkout closed.
    const another = await send('What vegetarian dish would you recommend?', {
      bagItems,
    });
    assert.equal(another.status, 200);
    assert.ok(another.offerDishId);
    const decline = await send('no', {
      bagItems,
      displayedDishIds: another.dishIds,
    });
    assert.equal(decline.status, 200);
    if (process.env.CHECK_DEEPSEEK === '1')
      assert.equal(decline.provider, 'deepseek');
    assert.equal(decline.bagAction, null);
    assert.deepEqual((await diner('orders')).orders, []);
  });

if (process.env.RUN_API_INTEGRATION === '1')
  test('a provider outage leaves a checkout conversation untouched and retryable', async (t) => {
    const f = await fixture({apiKey: 'integration-fixture-key'});
    t.after(f.close);
    const networkFetch = globalThis.fetch;
    let providerCalls = 0;
    t.mock.method(globalThis, 'fetch', (url, options) => {
      if (new URL(url).hostname !== 'api.deepseek.com')
        return networkFetch(url, options);
      providerCalls++;
      return Promise.resolve(new Response(null, {status: 503}));
    });
    const diner = browser(f.url);
    await diner('login', {name: 'Sam', email: 'outage@example.test'});
    const request = {
      text: 'Ready to check out!',
      context: {day: 'Friday', slot: 'dinner'},
      requestId: randomUUID(),
      bagItems: [{dishId: 'shish-tawook', quantity: 1}],
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await diner('chat', request);
      assert.equal(result.status, 503);
      assert.equal(result.bagAction, undefined);
    }
    assert.ok(providerCalls >= 2);
    assert.deepEqual((await diner('chat')).messages, []);
    assert.deepEqual((await diner('orders')).orders, []);
  });

if (
  process.env.RUN_API_INTEGRATION === '1' &&
  process.env.CHECK_DEEPSEEK === '1'
)
  test('live menu conversations resolve refinements and answer about the actual dish', async (t) => {
    const f = await fixture({deepseek: true});
    t.after(f.close);
    const menu = (await browser(f.url)('menu')).menu;
    const byId = new Map(menu.map((d) => [d.id, d]));

    async function conversation(name, slot, priorChat) {
      const diner = browser(f.url);
      const context = {day: 'Saturday', slot};
      const email = name.toLowerCase() + '@example.test';
      assert.equal((await diner('login', {name, email})).status, 200);
      let displayedDishIds = (await diner('recommend', {context})).dishIds;
      if (priorChat) {
        await seedChat(f.db, email, context, priorChat);
        displayedDishIds = priorChat.messages.at(-1).dishIds;
      }
      return async function send(text) {
        const result = await diner('chat', {
          context,
          text,
          requestId: randomUUID(),
          expectedEmail: email,
          displayedDishIds,
          bagItems: [],
        });
        assert.equal(result.status, 200, result.error);
        assert.equal(result.provider, 'deepseek');
        assert.equal(result.bagAction, null);
        if (result.dishIds.length) displayedDishIds = result.dishIds;
        const cards = result.dishIds.map((id) => byId.get(id));
        assert.ok(
          cards.every((d) => d?.images?.length),
          'Every suggestion has a catalog dish and photo',
        );
        if (result.offerDishId)
          assert.ok(result.dishIds.includes(result.offerDishId));
        return {
          reply: result.reply,
          cards,
          offered: byId.get(result.offerDishId),
        };
      };
    }

    await t.test(
      'a typo refines a light dinner and the follow-up identifies its protein',
      async () => {
        const send = await conversation('Ellis', 'dinner');
        const light = await send('i want a light thing today');
        assert.ok(light.cards.length);
        const protein = await send('i want a protain');
        const sources = ['chicken', 'salmon', 'shrimp', 'chickpea', 'egg'];
        const isLighterMain = (dish) =>
          sources.includes(dish.ingredients[0]) &&
          !dish.tags.includes('shareable');
        assert.ok(protein.offered, protein.reply);
        assert.ok(
          protein.cards.every(isLighterMain),
          JSON.stringify(protein.cards.map((d) => d.name)),
        );
        const details = await send('but where is the protein?');
        assert.ok(
          details.reply.toLowerCase().includes(protein.offered.ingredients[0]),
          'Explain the actual protein source in ' +
            protein.offered.name +
            ': ' +
            details.reply,
        );
        assert.notEqual(details.reply, protein.reply);
        assert.doesNotMatch(details.reply, /\b\d+(?:\.\d+)?\s*(?:g|grams?)\b/i);
        // Calories are available as menu estimates; protein grams are not.
        for (const match of details.reply.matchAll(/(\d+)\s*(?:kcal|calories)\b/gi))
          assert.ok([protein.offered, ...details.cards].some((dish) => dish.calories === Number(match[1])), details.reply);
        const correction = await send('no i want a meal with protein');
        assert.ok(
          correction.cards.length && correction.cards.every(isLighterMain),
          correction.reply,
        );
        assert.notEqual(
          correction.cards[0].id,
          protein.offered.id,
          'A correction should move on from the primary dish the diner just questioned.',
        );
        // The reply or its checked menu evidence should connect the choice back to lightness.
        assert.match(
          [protein.reply, correction.reply].join(' '),
          /light|lean|fresh|grilled|salad|greens|vegetables|cucumber/i,
        );
      },
    );

    await t.test(
      'an existing conversation can recover from the earlier beet salad suggestion',
      async () => {
        const send = await conversation('Morgan', 'dinner', {
          // Earlier deployed records had neither a meal brief nor a semantic/literal indicator.
          constraints: {
            rules: [{field: 'want', value: 'light', day: null, slot: null}],
          },
          messages: [
            {role: 'user', text: 'i want a light thing today'},
            {
              role: 'assistant',
              text: 'I’d suggest Garden Fattoush at $11. Light, with romaine and tomato.',
              offerDishId: 'fattoush',
              dishIds: ['fattoush', 'beet-feta-salad'],
            },
            {role: 'user', text: 'i want a protain'},
            {
              role: 'assistant',
              text: 'I’d suggest Roasted Beet & Feta at $13. Light, with beet and feta.',
              offerDishId: 'beet-feta-salad',
              dishIds: ['beet-feta-salad', 'fattoush'],
            },
          ],
        });
        const explanation = await send('but where is the protein?');
        assert.match(
          explanation.reply,
          /feta/i,
          'Address the actual dish the diner is questioning',
        );
        assert.doesNotMatch(
          explanation.reply,
          /\b\d+(?:\.\d+)?\s*g(?:rams?)?\b/i,
        );
        const corrected = await send('no i want a meal with protein');
        assert.ok(corrected.offered, corrected.reply);
        assert.ok(
          corrected.cards.every(
            (dish) =>
              !dish.tags.includes('shareable') &&
              (dish.tags.includes('high-protein') ||
                ['egg', 'chickpea', 'shrimp'].includes(dish.ingredients[0])),
          ),
          JSON.stringify(corrected.cards.map((d) => d.name)),
        );
      },
    );

    await t.test(
      'a legume-based meal retains vegan and price constraints',
      async () => {
        const send = await conversation('Casey', 'lunch');
        await send('I am vegan. Keep lunch under $15.');
        const refined = await send(
          "I'd like a filling meal built around legumes.",
        );
        assert.ok(refined.offered, refined.reply);
        assert.ok(
          refined.cards.every(
            (d) =>
              d.tags.includes('vegan') &&
              d.price < 15 &&
              d.ingredients.includes('chickpea'),
          ),
          JSON.stringify(refined.cards.map((d) => d.name)),
        );
        assert.ok(
          !refined.offered.tags.includes('shareable'),
          'Choose the meal as the primary offer',
        );
        const details = await send(
          'What legume is in the one you recommended?',
        );
        assert.match(details.reply, /chickpeas?|garbanzo/i);
      },
    );

    await t.test(
      'a creamy, floral dessert is found within the prior budget',
      async () => {
        const send = await conversation('Riley', 'afternoon');
        await send('I want an afternoon sweet for less than $10.');
        const floral = await send(
          'Actually I want something creamy with a floral flavor, same budget.',
        );
        assert.equal(floral.offered?.id, 'rose-panna-cotta', floral.reply);
        assert.ok(
          floral.cards.every(
            (d) =>
              d.tags.includes('dessert') &&
              d.price < 10 &&
              d.ingredients.includes('rose water'),
          ),
          JSON.stringify(floral.cards.map((d) => d.name)),
        );
        const details = await send("What's the floral ingredient in it?");
        assert.match(details.reply, /rose\s*water/i);
      },
    );
  });

if (
  process.env.RUN_API_INTEGRATION === '1' &&
  process.env.CHECK_DEEPSEEK === '1'
)
  test('a returning diner is offered their confirmed breakfast before other breakfast choices', async (t) => {
    const f = await fixture({deepseek: true});
    t.after(f.close);
    const diner = browser(f.url);
    const email = 'breakfast-memory@example.test';
    await diner('login', {name: 'Sam', email});
    const context = {day: 'Sunday', slot: 'breakfast'};
    const send = (text, extra = {}) =>
      diner('chat', {
        text,
        context,
        requestId: randomUUID(),
        expectedEmail: email,
        bagItems: [],
        ...extra,
      });
    await send('Please remember that I like chicken.');
    const order = await diner('orders', {
      context,
      items: [{dishId: 'date-pancakes', quantity: 1}],
      requestId: randomUUID(),
    });
    assert.equal(order.status, 201);
    await diner('chat/new', {});
    const picks = await diner('recommend', {context});
    assert.equal(picks.dishIds[0], 'date-pancakes');
    assert.equal(picks.openingOffer.dishId, 'date-pancakes');
    const opening = {
      displayedDishIds: picks.dishIds,
      openingDishId: picks.openingOffer.dishId,
    };
    const repeat = await send('order me a precfast', opening);
    assert.equal(repeat.status, 200, repeat.error);
    assert.equal(repeat.provider, 'deepseek');
    assert.equal(repeat.offerDishId, 'date-pancakes', repeat.reply);
    assert.equal(repeat.dishIds[0], 'date-pancakes');
    assert.ok(repeat.dishIds.length >= 2);
    const {menu} = await diner('menu');
    assert.ok(
      repeat.dishIds.every((id) =>
        menu.find((d) => d.id === id).slots.includes('breakfast'),
      ),
    );
    assert.match(repeat.reply, /last|again|previous|before/i);
    assert.match(repeat.reply, /Date Pancakes/i);
    assert.equal(repeat.bagAction, null);
    const different = await send(
      'Something savory instead of pancakes, please.',
    );
    assert.equal(different.status, 200, different.error);
    assert.ok(
      different.dishIds.length && !different.dishIds.includes('date-pancakes'),
      different.reply,
    );
    await diner('chat/new', {});
    const accept = await send('Yes, the same again please.', opening);
    assert.deepEqual(
      accept.bagAction,
      {type: 'add', dishId: 'date-pancakes', quantity: 1},
      accept.reply,
    );
    assert.equal((await diner('orders')).orders.length, 1);
  });

if (process.env.RUN_API_INTEGRATION === '1')
  test('calories follow discussed choices, live bag quantities and the saved receipt', async (t) => {
    const f = await fixture({deepseek: process.env.CHECK_DEEPSEEK === '1'});
    t.after(f.close);
    const diner = browser(f.url);
    const email = 'calorie-check@example.test';
    await diner('login', {email, name: 'Taylor'});
    const context = {day: 'Friday', slot: 'lunch'};
    const choices = ['fattoush', 'salmon-grain-bowl', 'date-pancakes'];
    const bagItems = [{dishId: 'fattoush', quantity: 2}, {dishId: 'date-pancakes', quantity: 1}];
    await seedChat(f.db, email, context, {messages: [
      {role: 'user', text: 'Are they healthy?'},
      {role: 'assistant', text: 'Garden Fattoush is a vegetable salad, Salmon Grain Bowl features fish and farro, and Date Pancakes are a sweet breakfast.', dishIds: choices},
    ]});
    const ask = async (text, items = bagItems) => {
      const result = await diner('chat', {text, context, requestId: randomUUID(), bagItems: items});
      assert.equal(result.status, 200, result.error);
      assert.equal(result.bagAction, null, result.reply);
      return result.reply;
    };
    assert.match(await ask('what are the total calories'), /1,400 kcal/);
    assert.match(await ask('How many calories are in my bag?'), /1,060 kcal/);
    const confirmed = await diner('orders', {context, requestId: randomUUID(), items: bagItems});
    assert.equal(confirmed.order.totalCalories, 1060);
    assert.match(await ask('How many calories in my last confirmed order?', []), /1,060 kcal/);
    assert.match(await ask('And how many calories are in my bag now?', []), /0 kcal/);
  });

if (process.env.RUN_API_INTEGRATION === '1' && process.env.CHECK_DEEPSEEK === '1')
  test('group proposals, guest restrictions, and conversational bag edits', async (t) => {
    const f = await fixture({deepseek: true});
    t.after(f.close);
    const diner = browser(f.url);
    const email = 'group@example.test';
    await diner('login', {email, name: 'Taylor'});
    const context = {day: 'Friday', slot: 'dinner'};
    let bagItems = [{dishId: 'hummus', quantity: 2}];
    async function send(text) {
      const body = {text, bagItems, bagEditVersion: 1, requestId: randomUUID(), context};
      const response = await diner('chat', body);
      assert.equal(response.status, 200, response.error);
      assert.equal(response.provider, 'deepseek');
      if (response.bagAction?.type === 'edit') {
        assert.deepEqual((await diner('chat', body)).bagAction, response.bagAction);
        bagItems = response.bagAction.items;
      }
      return response;
    }
    const cleared = await send('ok clear my back');
    assert.equal(cleared.bagAction?.type, 'edit', cleared.reply);
    assert.deepEqual(bagItems, []);
    const add = await send('Add two Date Pancakes and three Garden Fattoush to my bag.');
    assert.equal(add.bagAction?.type, 'edit', add.reply);
    const qty = (id) => bagItems.find((line) => line.dishId === id)?.quantity ?? 0;
    assert.equal(qty('date-pancakes'), 2);
    assert.equal(qty('fattoush'), 3);
    await send('Take one of the salads out.');
    assert.equal(qty('fattoush'), 2);
    await send('Remove the pancakes from my bag.');
    assert.equal(qty('date-pancakes'), 0);
    assert.equal(qty('fattoush'), 2);
    await send('no, delete all the items form the bag');
    assert.deepEqual(bagItems, []);
    const group = await send('Suggest dinner for me and three friends. One friend doesn’t eat eggs. Include a salad for us to share.');
    assert.equal(group.bagAction, null);
    const doc = () => f.db.collection('saffron_diners').findOne({_id: email});
    const profile = await doc();
    const proposal = profile.chat.groupProposal;
    assert.equal(proposal?.partySize, 4, group.reply);
    const {menu} = await diner('menu');
    assert.ok(proposal.items.some((line) => menu.find((d) => d.id === line.dishId).category === 'Salads'));
    assert.ok(proposal.items.every((line) => !menu.find((d) => d.id === line.dishId).allergens.includes('egg')));
    assert.equal(proposal.items.filter((line) => line.course === 'main').reduce((sum, line) => sum + line.quantity, 0), 4);
    assert.ok(!profile.preferences.rules.some((r) => r.value === 'egg'));
    const revised = await send('Before adding anything, change one of the mains to Harissa Salmon. Keep the salad and the same number of dinners.');
    assert.equal(revised.bagAction, null);
    const revisedProposal = (await doc()).chat.groupProposal;
    assert.ok(revisedProposal?.items.some((line) => line.dishId === 'harissa-salmon'), revised.reply);
    const accepted = await send('Yes, add the whole plan please.');
    assert.equal(accepted.bagAction?.type, 'edit', accepted.reply);
    assert.deepEqual(bagItems, revisedProposal.items.map(({dishId, quantity}) => ({dishId, quantity})));
    assert.deepEqual((await diner('orders')).orders, []);
  });

if (process.env.RUN_API_INTEGRATION === '1')
  test('an older weekday meal survives the recent history window', async (t) => {
    const f = await fixture();
    t.after(f.close);
    const a = browser(f.url);
    const email = 'weekday-recall@example.test';
    await a('login', {email, name: 'Kai'});
    const monday = {day: 'Monday', slot: 'dinner'};
    const original = await a('orders', {context: monday, items: [{dishId: 'steak-flatbread', quantity: 1}], requestId: randomUUID()});
    assert.equal(original.status, 201);
    const collection = f.db.collection('saffron_orders');
    const recent = {...await collection.findOne({_id: original.order.id}), context: {day: 'Friday', slot: 'lunch'}};
    await collection.insertMany(Array.from({length: 200}, (_, i) => ({
      ...recent, _id: randomUUID(), createdAt: new Date(recent.createdAt.getTime() + i + 1),
    })));
    const result = await a('recommend', {context: monday});
    assert.equal(result.openingOffer.dishId, 'steak-flatbread');
    assert.ok(result.memorySummary.includes('Your last Monday dinner order included Steak Flatbread.'));
    assert.ok(result.memorySummary.every((note) => !note.includes('201 previous orders')));
  });
