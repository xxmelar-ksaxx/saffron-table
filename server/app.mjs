import express from 'express';
import {createHmac, randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {
  catalog,
  dishMap,
  publicMenu,
  slots,
  days,
  validContext,
} from './menu.mjs';
import {confirmedTreat, converse, recommend} from './engine.mjs';
import {
  chatRequest,
  conversationWindow,
  replayTurn,
  replyView,
} from './chat-turn.mjs';
import {orderDraft, orderView, sameDraft, HttpError} from './orders.mjs';

const cookieName = 'saffron_session';
const sessionAge = 7 * 24 * 60 * 60 * 1000;
const adminEmail = 'admin@email.com';
const profileView = (user) => ({
  name: user.name,
  email: user._id,
  isAdmin: user._id === adminEmail,
});
function contextOf(body) {
  const ctx = body?.context;
  if (!ctx || !validContext(ctx))
    throw new HttpError(400, 'Choose a valid day and time.');
  return {day: ctx.day, slot: ctx.slot};
}
function memoryInput(user, orders, context) {
  const key = context.day + '/' + context.slot;
  return {
    menu: catalog,
    preferences: user.preferences || {},
    orders,
    context,
    constraints:
      user.chat?.contextKey === key &&
      (user.chat.orderAnchor ?? null) === (orders[0]?.id ?? null)
        ? user.chat.constraints || {}
        : {},
  };
}
function openingOffer(result) {
  const dish = dishMap.get(result.repeatDishId);
  if (!dish) return null;
  return {
    dishId: dish.id,
    text:
      'You had ' +
      dish.name +
      ' for your last ' +
      result.previousMeal.occasion +
      '. Would you like it again, or try something different?',
  };
}
function resultView(result) {
  return {
    dishIds: result.dishIds,
    reasons: result.reasons,
    memorySummary: result.insights,
  };
}
export async function createApp({db, config}) {
  const users = db.collection('saffron_diners'),
    sessions = db.collection('saffron_sessions'),
    orders = db.collection('saffron_orders');
  await Promise.all([
    sessions.createIndex({expiresAt: 1}, {expireAfterSeconds: 0}),
    orders.createIndex({email: 1, createdAt: -1}),
    orders.createIndex(
      {email: 1, 'treat.weekOf': 1},
      {
        unique: true,
        partialFilterExpression: {'treat.weekOf': {$type: 'string'}},
      },
    ),
  ]);
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({limit: '16kb'}));
  app.use('/api', (req, res, next) => {
    if (req.method !== 'POST') return next();
    if (req.get('sec-fetch-site') === 'cross-site')
      return res
        .status(403)
        .json({error: 'Please use the restaurant app to make this request.'});
    if (!req.is('application/json'))
      return res.status(415).json({error: 'Send a JSON request.'});
    next();
  });
  const hash = (token) =>
    createHmac('sha256', config.secret).update(token).digest('hex');
  async function identity(req) {
    const value = (req.headers.cookie || '')
      .split(';')
      .map((x) => x.trim())
      .find((x) => x.startsWith(cookieName + '='))
      ?.slice(cookieName.length + 1);
    if (!value || !/^[a-f0-9]{64}$/.test(value)) return null;
    const session = await sessions.findOne({
      _id: hash(value),
      expiresAt: {$gt: new Date()},
    });
    return session ? {email: session.email, sessionId: session._id} : null;
  }
  async function recentOrders(email) {
    const history = await orders
      .find({email})
      .sort({createdAt: -1, _id: -1})
      .limit(200)
      .map(orderView)
      .toArray();
    if (history.length < 200) return history;
    // Keep the latest receipt for older meal windows without counting
    // those isolated receipts as a representative sample for budgeting.
    const contexts = Array.from(new Map(history.map(({context}) => [
      context.day + '/' + context.slot, {'context.day': context.day, 'context.slot': context.slot},
    ])).values());
    const older = await orders.aggregate([
      {$match: {email, $nor: contexts}},
      {$sort: {createdAt: -1, _id: -1}},
      {$group: {_id: {day: '$context.day', slot: '$context.slot'}, receipt: {$first: '$$ROOT'}}},
      {$replaceWith: '$receipt'},
      {$sort: {createdAt: -1, _id: -1}},
    ]).toArray();
    history.push(...older.map((receipt) => ({...orderView(receipt), recallOnly: true})));
    if (!history.some((order) => order.treat)) {
      const marked = await orders.findOne(
        {email, 'treat.weekOf': {$type: 'string'}},
        {sort: {createdAt: -1}, projection: {treat: 1, createdAt: 1}},
      );
      if (marked)
        history.push({
          createdAt: marked.createdAt,
          treat: marked.treat,
          items: [],
        });
    }
    return history;
  }
  const cookieOptions = (req) => ({
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure:
      req.secure || req.get('x-forwarded-proto')?.split(',')[0] === 'https',
  });
  app.get('/api/health', async (_req, res) => {
    await db.command({ping: 1});
    res.json({status: 'ok'});
  });
  app.get('/api/menu', (_req, res) =>
    res.json({menu: publicMenu(config.cdn), slots, days}),
  );
  app.get('/api/me', async (req, res) => {
    const auth = await identity(req);
    const user = auth
      ? await users.findOne({_id: auth.email}, {projection: {name: 1}})
      : null;
    res.json({user: user ? profileView(user) : null});
  });
  app.post('/api/login', async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase()
        : '';
    if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
      throw new HttpError(400, 'Enter a valid email address.');
    let user;
    if (req.body.name === undefined) {
      user = await users.findOne({_id: email}, {projection: {name: 1}});
      if (!user) return res.json({needsName: true});
    } else {
      if (!name || name.length > 80)
        throw new HttpError(400, 'Enter a name of up to 80 characters.');
      user = await users.findOneAndUpdate(
        {_id: email},
        {
          $setOnInsert: {
            name,
            preferences: {},
            revision: 0,
            createdAt: new Date(),
            chat: {messages: []},
          },
        },
        {upsert: true, returnDocument: 'after', projection: {name: 1}},
      );
    }
    const prior = await identity(req);
    if (prior) await sessions.deleteOne({_id: prior.sessionId});
    const token = randomBytes(32).toString('hex');
    await sessions.insertOne({
      _id: hash(token),
      email,
      expiresAt: new Date(Date.now() + sessionAge),
    });
    res
      .cookie(cookieName, token, {...cookieOptions(req), maxAge: sessionAge})
      .json({user: profileView(user)});
  });
  app.use('/api', async (req, _res, next) => {
    const auth = await identity(req);
    if (!auth)
      throw new HttpError(401, 'Enter your email to open your table.');
    if (
      req.body?.expectedEmail !== undefined &&
      req.body.expectedEmail !== auth.email
    )
      throw new HttpError(
        409,
        'The active account changed. Reload before continuing.',
      );
    req.diner = auth;
    next();
  });
  app.post('/api/logout', async (req, res) => {
    await sessions.deleteOne({_id: req.diner.sessionId});
    res.clearCookie(cookieName, cookieOptions(req)).json({ok: true});
  });
  app.post('/api/recommend', async (req, res) => {
    const context = contextOf(req.body);
    const [user, history] = await Promise.all([
      users.findOne({_id: req.diner.email}),
      recentOrders(req.diner.email),
    ]);
    const result = recommend(memoryInput(user, history, context));
    res.json({...resultView(result), openingOffer: openingOffer(result)});
  });
  app.get('/api/chat', async (req, res) => {
    const user = await users.findOne(
      {_id: req.diner.email},
      {projection: {'chat.messages': 1}},
    );
    const messages = (user?.chat?.messages || []).map(
      ({fingerprint, ...message}) => message,
    );
    res.json({messages});
  });
  app.post('/api/chat/new', async (req, res) => {
    await users.updateOne(
      {_id: req.diner.email},
      {$set: {chat: {messages: []}}, $inc: {revision: 1}},
    );
    res.json({messages: []});
  });
  app.post('/api/chat', async (req, res) => {
    const context = contextOf(req.body);
    const request = chatRequest(req.body, context);
    const {text, requestId, bagItems} = request;
    const [user, history] = await Promise.all([
      users.findOne({_id: req.diner.email}),
      recentOrders(req.diner.email),
    ]);
    const messages = user.chat?.messages || [];
    const contextKey = context.day + '/' + context.slot;
    const orderAnchor = history[0]?.id ?? null;
    const replay = replayTurn(user, request, orderAnchor);
    if (replay) return res.json(replay);
    const {messages: lastMessages, conversation} = conversationWindow(
      user.chat,
      context,
      orderAnchor,
    );
    const input = memoryInput(user, history, context);
    // A diner can refer to opening picks or to cards still visible from an
    // earlier time selection. Preserve their display order without replaying
    // the old meal's conversation or temporary restrictions.
    const opening = !messages.length ? recommend(input) : null;
    const cardIds = request.displayed ?? opening?.dishIds ?? [];
    const offer =
      opening &&
      request.openingDishId &&
      request.openingDishId === opening.repeatDishId &&
      cardIds[0] === request.openingDishId
        ? openingOffer(opening)
        : null;
    const priorCards =
      lastMessages.findLast((m) => m.role === 'assistant' && m.dishIds?.length)
        ?.dishIds || [];
    if (
      cardIds.length &&
      (cardIds.length !== priorCards.length ||
        cardIds.some((id, i) => id !== priorCards[i]))
    ) {
      lastMessages.push({
        role: 'assistant',
        text:
          offer?.text ??
          'The most recent dish cards displayed in this chat are listed in their on-screen order.',
        dishIds: cardIds,
        displayOnly: !offer,
        offerDishId: offer?.dishId ?? null,
      });
    }
    const result = await converse({
      ...input,
      messages: lastMessages,
      conversation,
      bagItems,
      text,
      apiKey: config.apiKey,
    });
    const assistant = {
      role: 'assistant',
      text: result.reply,
      ...resultView(result),
      context,
      orderAnchor,
      requestId,
      fingerprint: request.fingerprint,
      provider: result.provider,
      offerDishId: result.offerDishId ?? null,
      bagAction: request.handlesBag ? (result.bagAction ?? null) : null,
      awaitingSelection: result.awaitingSelection === true,
    };
    // Older open browser tabs can discuss a choice but cannot apply a chat add.
    if (!request.handlesBag && result.bagAction?.type === 'add') {
      const dish = dishMap.get(result.bagAction.dishId);
      assistant.text =
        dish.name + ' it is. Tap the + on its card to add it to your bag.';
      assistant.dishIds = [dish.id];
    }
    if (!request.handlesEdit && result.bagAction?.type === 'edit') {
      assistant.bagAction = null;
      assistant.text = 'Refresh the page and send that bag change again.';
    }
    const updated = [
      ...messages,
      {role: 'user', text, context, orderAnchor, requestId},
      assistant,
    ].slice(-60);
    // Persist long-term corrections and their originating turn together. Another tab or
    // a new conversation can invalidate the model's snapshot while it is thinking.
    const write = await users.updateOne(
      {_id: user._id, revision: user.revision},
      {
        $set: {
          preferences: result.preferences,
          chat: {
            messages: updated,
            constraints: result.constraints,
            groupProposal: result.groupProposal,
            brief: result.brief ?? conversation.brief,
            earlierBriefs: conversation.earlierBriefs,
            contextKey,
            orderAnchor,
          },
        },
        $inc: {revision: 1},
        $push: {recentChatRequests: {$each: [requestId], $slice: -128}},
      },
    );
    if (!write.modifiedCount) {
      const latest = await users.findOne(
        {_id: user._id},
        {projection: {chat: 1, recentChatRequests: 1}},
      );
      const concurrent = replayTurn(latest, request, orderAnchor);
      if (concurrent) return res.json(concurrent);
      throw new HttpError(
        409,
        'Your conversation changed in another tab. Reload it and send your message again.',
      );
    }
    res.json(replyView(assistant));
  });
  app.get('/api/orders', async (req, res) => {
    res.json({
      orders: await orders
        .find({email: req.diner.email})
        .sort({createdAt: -1})
        .map(orderView)
        .toArray(),
    });
  });
  app.post('/api/orders', async (req, res) => {
    const draft = orderDraft(req.diner.email, req.body);
    const [user, history] = await Promise.all([
      users.findOne({_id: req.diner.email}),
      recentOrders(req.diner.email),
    ]);
    const treat = confirmedTreat({
      ...memoryInput(user, history, draft.context),
      items: draft.items,
      now: draft.createdAt,
    });
    if (treat) draft.treat = treat;
    try {
      try {
        await orders.insertOne(draft);
      } catch (error) {
        // Two different checkouts may race for the same weekly treat. Both
        // purchases are valid, but only the first can consume the occasion.
        if (
          error.code !== 11000 ||
          !error.keyPattern?.['treat.weekOf'] ||
          !draft.treat
        )
          throw error;
        delete draft.treat;
        await orders.insertOne(draft);
      }
    } catch (error) {
      if (error.code !== 11000) throw error;
      const prev = await orders.findOne({
        _id: draft._id,
        email: req.diner.email,
      });
      if (!prev || !sameDraft(prev, draft))
        throw new HttpError(
          409,
          'This checkout was already used for another order.',
        );
      return res.json({order: orderView(prev)});
    }
    res.status(201).json({order: orderView(draft)});
  });
  app.get('/api/admin', async (req, res) => {
    if (req.diner.email !== adminEmail)
      throw new HttpError(403, 'This view is for the demo administrator.');
    const [summary] = await orders
      .aggregate([
        {
          $facet: {
            totals: [
              {
                $group: {
                  _id: null,
                  orderCount: {$sum: 1},
                  revenue: {$sum: '$total'},
                  averageOrder: {$avg: '$total'},
                },
              },
            ],
            topDishes: [
              {$unwind: '$items'},
              {
                $group: {
                  _id: '$items.dishId',
                  name: {$first: '$items.name'},
                  quantity: {$sum: '$items.quantity'},
                },
              },
              {$sort: {quantity: -1, _id: 1}},
              {$limit: 8},
            ],
            bySlot: [{$group: {_id: '$context.slot', count: {$sum: 1}}}],
          },
        },
      ])
      .toArray();
    const totals = summary.totals[0] || {};
    res.json({
      orderCount: totals.orderCount || 0,
      revenue: totals.revenue || 0,
      averageOrder: Math.round((totals.averageOrder || 0) * 100) / 100,
      topDishes: summary.topDishes.map((x) => ({
        dishId: x._id,
        name: x.name,
        quantity: x.quantity,
      })),
      bySlot: slots.map(({id}) => ({
        slot: id,
        count: summary.bySlot.find((x) => x._id === id)?.count || 0,
      })),
    });
  });
  app.use('/api', (_req, res) =>
    res.status(404).json({error: 'Unknown API route.'}),
  );
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  app.use(express.static(dist, {index: 'index.html'}));
  app.get('/{*path}', (req, res, next) => {
    if (req.path.includes('.')) return next();
    res.sendFile(dist + 'index.html');
  });
  app.use((error, _req, res, _next) => {
    const code =
      error instanceof HttpError
        ? error.status
        : [400, 413].includes(error.status)
          ? error.status
          : 500;
    if (code === 500)
      console.error(
        'Saffron request failed:',
        error.name,
        typeof error.code === 'number' ? error.code : '',
      );
    res.status(code).json({
      error:
        error instanceof HttpError
          ? error.message
          : code === 413
            ? 'Request is too large.'
            : code === 400
              ? 'Invalid request.'
              : 'Something went wrong at the table. Try again in a moment.',
    });
  });
  return app;
}
