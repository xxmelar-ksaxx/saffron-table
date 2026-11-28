import assert from 'node:assert/strict';
import {access, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium, expect} from '@playwright/test';
import {fixture} from './api.integration.mjs';

await access(new URL('../dist/index.html', import.meta.url)).catch(() => {
  throw new Error('Run npm run build before running the browser checks.');
});
const screenshots = await mkdtemp(join(tmpdir(), 'saffron-browser-'));
const errors = [];
const app = await fixture();
let browser;

async function visit(context) {
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.arrivingReplies = [];
    document.addEventListener('animationstart', (event) => {
      if (
        event.animationName === 'reply-arrival' &&
        event.target.matches('.message.theirs .message-text')
      )
        window.arrivingReplies.push(event.target.textContent);
    });
  });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(app.url);
  await expect(page.getByRole('button', {name: 'Take a seat'})).toBeVisible();
  return page;
}

async function checkWidth(page, screen) {
  const excess = await page.evaluate(() => {
    const doc = document.documentElement;
    const dialog = document.querySelector('dialog[open]');
    return Math.max(
      doc.scrollWidth - doc.clientWidth,
      dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
    );
  });
  assert.ok(excess <= 1, `${screen} overflows horizontally by ${excess}px`);
}

async function snapshot(page, name) {
  await checkWidth(page, name);
  await expect(page.locator('#toast.visible')).toHaveCount(0, {timeout: 5000});
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          return [...document.images].every((image) => {
            const box = image.getBoundingClientRect();
            const inView =
              box.width > 0 &&
              box.height > 0 &&
              box.bottom > 0 &&
              box.top < innerHeight &&
              box.right > 0 &&
              box.left < innerWidth;
            return !inView || (image.complete && image.naturalWidth > 0);
          });
        }),
      {message: `Visible dish photos loaded on ${name}`, timeout: 20000},
    )
    .toBe(true);
  await page.screenshot({
    path: join(screenshots, name + '.png'),
    animations: 'disabled',
  });
}

async function signIn(page, name, email) {
  const seat = page.getByRole('button', {name: 'Take a seat'});
  await expect(seat).toBeVisible();
  await expect(page.getByLabel('Your name')).toHaveCount(0);
  const welcomeNodes = await page.evaluateHandle(() => [
    document.querySelector('#welcome-photo img'),
    document.querySelector('#login-form'),
    document.querySelector('#login-form [type="submit"]'),
  ]);
  await page.getByLabel('Email address').fill(email);
  await seat.click();
  if (name) {
    await expect(page.getByLabel('Your name')).toBeFocused();
    await expect(page.locator('.login-address')).toContainText(email);
    await page.getByRole('button', {name: 'Change email'}).click();
    await expect(page.getByLabel('Email address')).toHaveValue(email);
    await seat.click();
    await expect(page.getByLabel('Your name')).toBeFocused();
    assert.ok(await welcomeNodes.evaluate((nodes) => nodes.every((node) => node.isConnected)),
      'Switching sign-in steps must preserve the photo, form, and submit button');
    await page.getByLabel('Your name').fill(name);
    await seat.click();
  }
  await welcomeNodes.dispose();
  await expect(
    page.locator('.chat-log .hello, .chat-log .message').first(),
  ).toBeVisible();
  await expect(page.locator('#chat-form')).toBeVisible();
}

async function checkOpening(page) {
  const log = page.locator('#chat-log');
  await expect(log.locator('.hello')).toBeVisible();
  const starter = log.locator('.starter-picks');
  await expect(starter).toContainText('Picked for you');
  await expect(starter.locator('.chat-dish img').first()).toBeVisible();
  await expect(starter.locator('.chat-dish .chat-price').first()).toContainText(
    '$',
  );
  await expect(page.locator('#recommendations')).toHaveCount(0);
  assert.equal(
    await log.evaluate((el) => el.scrollTop),
    0,
    'Welcome begins at the top',
  );
  await checkComposer(page);
  return starter;
}

async function checkComposer(page) {
  const visible = await page.locator('#chat-form').evaluate((form) => {
    const rect = form.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= window.innerHeight + 1;
  });
  assert.ok(visible, 'Composer should be accessible within the viewport');
}

async function sendTurn(page, text) {
  const response = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/chat' &&
      r.request().method() === 'POST',
  );
  await page.getByLabel('Message your table assistant').fill(text);
  await page.getByRole('button', {name: 'Send message'}).click();
  const result = await response;
  assert.equal(result.status(), 200);
  const answer = await result.json();
  const turn = page.locator('#chat-log .message.theirs').last();
  await expect(turn.locator('.message-text')).toHaveText(answer.reply);
  await expect(page.locator('#chat-log .starter-picks')).toHaveCount(0);
  await checkComposer(page);
  return {answer, turn};
}

async function afterPaint(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
}

async function checkReplyMotion(page, reply, reduced = false) {
  const count = () =>
    page.evaluate(
      (text) => window.arrivingReplies.filter((item) => item === text).length,
      reply,
    );
  if (reduced) {
    const text = page.locator('#chat-log .message.theirs .message-text').last();
    await expect(text).not.toHaveCSS('animation-name', /reply-arrival/);
    await afterPaint(page);
    assert.equal(await count(), 0, 'Reduced motion skips the reply entrance');
  } else {
    await expect
      .poll(count, {message: 'New reply starts its entrance once'})
      .toBe(1);
  }
}

async function verifyReviewPopup(page, words, dishName) {
  const orderIds = async () => {
    const result = await (
      await page.request.get(app.url + '/api/orders')
    ).json();
    return result.orders.map((order) => order.id);
  };
  const before = await orderIds();
  const {answer, turn} = await sendTurn(page, words);
  assert.equal(answer.bagAction?.type, 'review');
  await expect(turn.locator('.chat-dish')).toHaveCount(0);
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.bag-line')).toContainText(dishName);
  await expect(
    dialog.getByRole('button', {name: 'Confirm demo order'}),
  ).toBeVisible();
  await snapshot(page, 'chat-bag-review-' + page.viewportSize().width);
  assert.deepEqual(
    await orderIds(),
    before,
    'Opening the bag does not confirm the order',
  );
  await dialog.getByRole('button', {name: 'Close', exact: true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    turn.getByRole('button', {name: 'View bag', exact: true}),
  ).toBeVisible();
  return answer;
}

async function checkReplyCards(turn, answer, menu) {
  assert.ok(answer.dishIds.length, 'Expected a menu recommendation');
  const cards = turn.locator('.chat-dish');
  await expect(cards).toHaveCount(answer.dishIds.length);
  for (const id of answer.dishIds) {
    const dish = menu.find((item) => item.id === id);
    assert.ok(dish, 'Dish is in the restaurant catalog');
    const card = cards.filter({
      has: turn.page().locator('[data-add="' + id + '"]'),
    });
    await expect(card).toContainText(dish.name);
    await expect(card.locator('.chat-price')).toContainText('$' + dish.price);
    await expect(card.locator('img')).toHaveAttribute('src', /-1\.webp/);
  }
  return cards.first();
}

async function sendAcrossReload(page, words) {
  // Let the server commit the turn, then simulate leaving the page before the
  // result reaches the client. The same tab must resume the same request.
  const committed = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(
    '**/api/chat',
    async (route) => {
      try {
        const requestId = route.request().postDataJSON().requestId;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        const receipt = await response.json();
        assert.ok(requestId);
        committed.resolve({requestId, receipt});
        await release.promise;
        // Navigation may already have cancelled this original browser request.
        await route.fulfill({response}).catch(() => {});
      } catch (error) {
        committed.reject(error);
      }
    },
    {times: 1},
  );
  try {
    await page.getByLabel('Message your table assistant').fill(words);
    await page.getByRole('button', {name: 'Send message'}).click();
    const {requestId, receipt} = await committed.promise;
    const resumed = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === '/api/chat' &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON()?.requestId === requestId,
    );
    await page.reload({waitUntil: 'domcontentloaded'});
    release.resolve();
    const retry = await resumed;
    assert.equal(retry.status(), 200);
    const answer = await retry.json();
    assert.equal(answer.reply, receipt.reply);
    assert.deepEqual(answer.bagAction, receipt.bagAction);
    const turn = page.locator('#chat-log .message.theirs').last();
    await expect(turn.locator('.message-text')).toHaveText(answer.reply);
    await expect(
      page
        .locator('#chat-log .message.mine')
        .getByText(words, {exact: true}),
    ).toHaveCount(1);
    return {answer, turn};
  } finally {
    release.resolve();
  }
}

async function verifyAcceptedDish(page, id, name, words, send = sendTurn) {
  const {answer, turn} = await send(page, words);
  assert.deepEqual(answer.bagAction, {type: 'add', dishId: id, quantity: 1});
  assert.match(
    answer.reply,
    /anything else|something else|another|else would you|anything more/i,
  );
  await expect(turn.locator('.message-text')).toContainText(name);
  await expect(turn.locator('.chat-dish')).toHaveCount(0);
  await expect(page.locator('.bag-button b')).toHaveText('1');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const viewBag = turn.getByRole('button', {name: 'View bag', exact: true});
  await viewBag.click();
  const lines = page.locator('dialog .bag-line');
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText(name);
  await expect(lines.first().locator('.quantity span')).toHaveText('1');
  await page.getByRole('button', {name: 'Close', exact: true}).click();
  return answer;
}

async function startNewChat(page) {
  await page.locator('[data-action="new-chat"]').click();
  await page.locator('[data-action="new-chat-confirm"]').click();
  await expect(page.locator('#chat-log .message.theirs')).toHaveCount(0);
  return checkOpening(page);
}

async function openMenu(page) {
  await page.getByRole('button', {name: 'Menu', exact: true}).click();
  await expect(page.locator('.menu-grid article')).toHaveCount(24);
}

async function swipe(page, cdp, direction) {
  const box = await page.locator('dialog .gallery').boundingBox();
  assert.ok(box);
  const y = Math.round(box.y + box.height / 2);
  const x = (fraction) => Math.round(box.x + box.width * fraction);
  const from = direction === 'left' ? 0.8 : 0.2;
  const to = 1 - from;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{x: x(from), y}],
  });
  for (const progress of [0.25, 0.5, 0.75, 1]) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{x: x(from + (to - from) * progress), y}],
    });
  }
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
}

// Delay a chat edit while another tab changes the actual bag.
async function checkStaleBagEdit(browser) {
  const context = await browser.newContext();
  const chat = await context.newPage();
  await chat.request.post(app.url + '/api/login', {data: {email: 'bag-edit@example.test', name: 'Sam'}});
  await chat.goto(app.url);
  await chat.locator('.starter-picks [data-add]').first().click();
  const menuTab = await context.newPage();
  await menuTab.goto(app.url);
  await menuTab.locator('.desktop-nav [data-tab="menu"]').click();
  const received = Promise.withResolvers();
  const release = Promise.withResolvers();
  try {
    await chat.route('**/api/chat', async (route) => {
      const {requestId} = route.request().postDataJSON();
      received.resolve();
      await release.promise;
      await route.fulfill({json: {requestId, reply: 'Your bag is empty.', dishIds: [],
        bagAction: {type: 'edit', items: []}}});
    }, {times: 1});
    await chat.getByLabel('Message your table assistant').fill('Clear my bag.');
    await chat.getByRole('button', {name: 'Send message'}).click();
    await received.promise;
    await menuTab.locator('button[data-add="fattoush"]').click();
    await expect(menuTab.locator('.bag-button b')).toHaveText('2');
    release.resolve();
    await expect(chat.locator('.message.theirs .message-text').last()).toContainText('Your bag changed');
    await expect(chat.locator('.bag-button b')).toHaveText('2');
  } finally {
    release.resolve();
    await context.close();
  }
}

try {
  browser = await chromium.launch({channel: 'chrome'});
  await checkStaleBagEdit(browser);
  const desktop = await browser.newContext({
    viewport: {width: 1440, height: 960},
  });
  const page = await visit(desktop);
  await snapshot(page, 'desktop-welcome');
  await signIn(page, 'River', 'river@example.test');
  await expect(
    page.getByRole('button', {name: 'Admin', exact: true}),
  ).toHaveCount(0);
  const {menu} = await (await page.request.get(app.url + '/api/menu')).json();
  await page.getByLabel('Day', {exact: true}).selectOption('Saturday');
  await page.getByLabel('Time', {exact: true}).selectOption('breakfast');
  const starter = await checkOpening(page);
  await expect(starter.locator('[data-add="shakshuka"]')).toBeVisible();
  await snapshot(page, 'desktop-opening');

  const greeting = await sendTurn(page, 'hi there');
  assert.match(greeting.answer.reply, /Saturday/i);
  assert.match(greeting.answer.reply, /breakfast/i);
  assert.match(greeting.answer.reply, /\?/);
  await checkReplyMotion(page, greeting.answer.reply);
  await snapshot(page, 'desktop-greeting');
  const ambiguous = await sendTurn(page, 'Let us do it');
  assert.ok(
    !ambiguous.answer.bagAction,
    'A greeting has no single offered dish',
  );
  assert.match(ambiguous.answer.reply, /which|what|choose/i);
  await expect(page.locator('.bag-button b')).toHaveText('0');
  await checkReplyMotion(page, greeting.answer.reply);

  const breakfast = await sendTurn(
    page,
    'What would you recommend for breakfast under $15?',
  );
  await checkReplyCards(breakfast.turn, breakfast.answer, menu);
  for (const id of breakfast.answer.dishIds)
    assert.ok(menu.find((dish) => dish.id === id).price < 15);
  const secondDish = menu.find(
    (dish) => dish.id === breakfast.answer.dishIds[1],
  );
  const details = await sendTurn(
    page,
    'Which ingredients are in the second one?',
  );
  assert.ok(details.answer.reply.includes(secondDish.name));
  assert.ok(details.answer.reply.includes(secondDish.ingredients[0]));
  await page.getByLabel('Day', {exact: true}).selectOption('Friday');
  await page.getByLabel('Time', {exact: true}).selectOption('dinner');
  await expect(page.locator('#chat-log .starter-picks')).toHaveCount(0);
  await expect(breakfast.turn).toContainText('Saturday');
  const dinner = await sendTurn(
    page,
    'I like chicken. What would you suggest for Friday dinner?',
  );
  const dishCard = await checkReplyCards(dinner.turn, dinner.answer, menu);
  const chosenDish = menu.find((dish) => dish.id === dinner.answer.dishIds[0]);
  assert.equal(chosenDish.id, 'shish-tawook');
  assert.ok(dinner.answer.reply.includes(chosenDish.name));
  assert.ok(
    dinner.answer.dishIds.length > 1,
    'There are alternatives beside the lead offer',
  );
  const chosenPrice = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(chosenDish.price);
  await snapshot(page, 'desktop-table');
  await dishCard.locator('[data-dish]').first().click();
  await expect(page.locator('dialog')).toContainText(chosenDish.name);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const accepted = await verifyAcceptedDish(
    page,
    chosenDish.id,
    chosenDish.name,
    'let us do it',
  );
  await snapshot(page, 'desktop-chat-acceptance');
  assert.deepEqual(
    (await (await page.request.get(app.url + '/api/orders')).json()).orders,
    [],
    'An accepted chat suggestion still needs checkout',
  );
  await page.reload();
  const restored = page.locator('#chat-log .message.theirs').last();
  await expect(restored.locator('.message-text')).toHaveText(accepted.reply);
  await afterPaint(page);
  assert.deepEqual(
    await page.evaluate(() => window.arrivingReplies),
    [],
    'Restored history stays still',
  );
  await expect(page.locator('.bag-button b')).toHaveText('1');
  const done = await verifyReviewPopup(page, 'no', chosenDish.name);
  await page.reload();
  await expect(restored.locator('.message-text')).toHaveText(done.reply);
  await afterPaint(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.deepEqual(await page.evaluate(() => window.arrivingReplies), []);
  const newOffer = await sendTurn(
    page,
    'What else would you recommend for dinner?',
  );
  assert.ok(newOffer.answer.dishIds.length);
  const declined = await sendTurn(page, 'no');
  assert.ok(
    !declined.answer.bagAction,
    'Declining a recommendation leaves the conversation open',
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.bag-button b')).toHaveText('1');
  const thanks = await sendTurn(page, 'Thank you!');
  await expect(thanks.turn.locator('.chat-dish')).toHaveCount(0);
  await expect(page.locator('.bag-button b')).toHaveText('1');
  await openMenu(page);
  const filters = page.locator('[data-category]');
  assert.ok((await filters.count()) >= 9);
  await filters.nth(1).click();
  assert.ok((await page.locator('.menu-grid article').count()) < 24);
  await page.getByRole('button', {name: 'All dishes'}).click();
  await snapshot(page, 'desktop-menu');
  await page.locator('.dish-image[data-dish="lamb-chops"]').click();
  const gallery = page.locator('dialog .gallery img');
  await expect(gallery).toHaveAttribute('data-photo-index', '0');
  await page.keyboard.press('ArrowRight');
  await expect(gallery).toHaveAttribute('data-photo-index', '1');
  await expect
    .poll(() => gallery.evaluate((img) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  await snapshot(page, 'desktop-gallery');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', {name: 'Order bag, 1 items'}).click();
  await snapshot(page, 'desktop-checkout');
  await page.getByRole('button', {name: 'Confirm demo order'}).click();
  await expect(page.getByText('Order confirmed', {exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'View order history'}).click();
  await expect(page.locator('.order-record')).toHaveCount(1);
  await expect(page.locator('.order-record')).toContainText('Friday');
  await expect(page.locator('.order-record')).toContainText(chosenPrice);
  await snapshot(page, 'desktop-history');
  await page.getByRole('button', {name: 'Account for River'}).click();
  await page.getByRole('button', {name: 'Sign out'}).click();
  await signIn(page, 'Kitchen', 'admin@email.com');
  await page.getByRole('button', {name: 'Admin', exact: true}).click();
  await expect(page.getByText('1 sold', {exact: true})).toBeVisible();
  await expect(page.locator('.stats')).toContainText(chosenPrice);
  await snapshot(page, 'desktop-admin');
  await desktop.close();

  for (const width of [390, 320]) {
    const mobile = await browser.newContext({
      viewport: {width, height: width === 390 ? 844 : 693},
      isMobile: true,
      hasTouch: true,
      reducedMotion: width === 320 ? 'reduce' : 'no-preference',
    });
    const phone = await visit(mobile);
    await snapshot(phone, `mobile-${width}-welcome`);
    await signIn(phone, null, 'river@example.test');
    await expect(
      phone.locator('#chat-log .message.theirs').last(),
    ).toBeVisible();
    await startNewChat(phone);
    await phone.getByLabel('Day', {exact: true}).selectOption('Saturday');
    await phone.getByLabel('Time', {exact: true}).selectOption('breakfast');
    const morningPicks = await checkOpening(phone);
    const startingIds = await morningPicks
      .locator('.chat-dish')
      .evaluateAll((cards) => cards.map((card) => card.dataset.suggestedId));
    assert.ok(
      startingIds.every((id) =>
        menu.find((dish) => dish.id === id).slots.includes('breakfast'),
      ),
    );
    await snapshot(phone, `mobile-${width}-opening`);
    const morning = await sendTurn(phone, 'hi there');
    await checkReplyMotion(phone, morning.answer.reply, width === 320);
    assert.match(morning.answer.reply, /Saturday/i);
    assert.match(morning.answer.reply, /breakfast/i);
    const picks = await sendTurn(
      phone,
      'Which dishes would you recommend now?',
    );
    const firstCard = await checkReplyCards(picks.turn, picks.answer, menu);
    assert.ok(
      picks.answer.dishIds.every((id) =>
        menu.find((dish) => dish.id === id).slots.includes('breakfast'),
      ),
    );
    await snapshot(phone, `mobile-${width}-table`);
    await firstCard.locator('[data-dish]').first().click();
    await expect(phone.getByRole('dialog')).toBeVisible();
    await phone.getByRole('button', {name: 'Close', exact: true}).click();
    await expect(phone.getByRole('dialog')).toHaveCount(0);
    const meal = menu.find((dish) => dish.id === picks.answer.dishIds[0]);
    await verifyAcceptedDish(
      phone,
      meal.id,
      meal.name,
      'Let’s do it',
      width === 390 ? sendAcrossReload : sendTurn,
    );
    if (width === 390) {
      await expect(phone.getByLabel('Day', {exact: true})).toHaveValue(
        'Saturday',
      );
      await expect(phone.getByLabel('Time', {exact: true})).toHaveValue(
        'breakfast',
      );
    }
    if (width === 320) {
      const again = await sendTurn(phone, 'Yes');
      assert.ok(
        !again.answer.bagAction,
        'Saying yes to anything else asks for the next choice',
      );
      await expect(phone.locator('.bag-button b')).toHaveText('1');
    }
    await verifyReviewPopup(
      phone,
      width === 390 ? 'no' : 'Nothing else, thanks.',
      meal.name,
    );
    // Manual cart controls continue to work alongside conversational selection.
    await phone
      .locator('#chat-log [data-add="' + meal.id + '"]')
      .last()
      .click();
    await expect(phone.locator('.bag-button b')).toHaveText('2');
    await openMenu(phone);
    await snapshot(phone, `mobile-${width}-menu`);
    await phone.locator('.dish-image').first().click();
    const cdp = await mobile.newCDPSession(phone);
    await swipe(phone, cdp, 'left');
    await expect(phone.locator('dialog .gallery img')).toHaveAttribute(
      'data-photo-index',
      '1',
    );
    await swipe(phone, cdp, 'right');
    await expect(phone.locator('dialog .gallery img')).toHaveAttribute(
      'data-photo-index',
      '0',
    );
    await snapshot(phone, `mobile-${width}-gallery`);
    await phone.getByRole('button', {name: 'Close', exact: true}).click();
    await phone.getByRole('button', {name: 'History', exact: true}).click();
    await expect(phone.locator('.order-record')).toContainText(chosenPrice);
    await snapshot(phone, `mobile-${width}-history`);
    await mobile.close();
  }
  assert.deepEqual(errors, [], 'Browser emitted errors');
  console.log('Desktop and mobile browser checks passed.');
} finally {
  console.log('Screenshots:', screenshots);
  try {
    await browser?.close();
  } finally {
    await app.close();
  }
}
