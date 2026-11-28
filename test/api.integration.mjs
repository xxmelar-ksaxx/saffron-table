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
    return {url: 'http://127.0.0.1:' + server.address().port, close};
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
    await a('login', {name: 'Ava', email});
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
