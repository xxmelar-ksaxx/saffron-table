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
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', {name: 'Take a seat'}).click();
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

try {
  browser = await chromium.launch({channel: 'chrome'});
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
  await snapshot(page, 'desktop-greeting');

  const breakfast = await sendTurn(
    page,
    'What would you recommend for breakfast under $15?',
  );
  await checkReplyCards(breakfast.turn, breakfast.answer, menu);
  for (const id of breakfast.answer.dishIds)
    assert.ok(menu.find((dish) => dish.id === id).price < 15);
  await page.getByLabel('Day', {exact: true}).selectOption('Friday');
  await page.getByLabel('Time', {exact: true}).selectOption('dinner');
  await expect(page.locator('#chat-log .starter-picks')).toHaveCount(0);
  await expect(breakfast.turn).toContainText('Saturday');
  const dinner = await sendTurn(
    page,
    'I love grilled dishes. What would you suggest for Friday dinner?',
  );
  const dishCard = await checkReplyCards(dinner.turn, dinner.answer, menu);
  const chosenDish = menu.find((dish) => dish.id === dinner.answer.dishIds[0]);
  const chosenPrice = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
  }).format(chosenDish.price);
  await snapshot(page, 'desktop-table');
  await dishCard.locator('[data-dish]').first().click();
  await expect(page.locator('dialog')).toContainText(chosenDish.name);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await dishCard.locator('[data-add]').click();
  const secondDish = menu.find((dish) => dish.id === dinner.answer.dishIds[1]);
  const details = await sendTurn(
    page,
    'Which ingredients are in the second one?',
  );
  assert.ok(details.answer.reply.includes(secondDish.name));
  assert.ok(details.answer.reply.includes(secondDish.ingredients[0]));
  const thanks = await sendTurn(page, 'Thank you!');
  await expect(thanks.turn.locator('.chat-dish')).toHaveCount(0);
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
    });
    const phone = await visit(mobile);
    await snapshot(phone, `mobile-${width}-welcome`);
    await signIn(phone, 'River', 'river@example.test');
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
