import './styles.css';
import './chat.css';
import { icon } from './icons.js';

const app = document.querySelector('#app');
const modal = document.querySelector('#overlay');
const toastBox = document.querySelector('#toast');
const currency = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
});
const dateFmt = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const daysDefault = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];
const store = {
  menu: [],
  days: daysDefault,
  slots: [],
  user: null,
  tab: 'table',
  ctx: { day: '', slot: '' },
  catalogFilter: 'All',
  history: null,
  admin: null,
  recs: null,
  recStatus: 'idle',
  recError: '',
  messages: [],
  chatError: '',
  chatSending: false,
  chatLoaded: false,
  draft: '',
  cart: {},
  bagReceipts: {},
  lastCheckout: null,
  orderKey: null,
  checkingOut: false,
  showSuccess: null,
  initialized: false,
};
let activeDialog = null,
  dialogRevision = 0,
  photoIndex = 0,
  heroIndex = 0,
  loadingRevision = 0,
  recRevision = 0,
  ordersRevision = 0;
let toastTimer, successTimer, closeTimer;
const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ],
  );
const el = (selector, parent = document) => parent.querySelector(selector);
const byId = (id) => store.menu.find((dish) => dish.id === id);
const kcal = (value) => '≈ ' + Number(value).toLocaleString('en-US') + ' kcal';
const price = (value) => currency.format(Number(value) || 0);
const count = () => Object.values(store.cart).reduce((sum, n) => sum + n, 0);
const total = () =>
  Object.entries(store.cart).reduce(
    (sum, [id, q]) => sum + (byId(id)?.price || 0) * q,
    0,
  );
const slotLabel = (id) =>
  store.slots.find((slot) => slot.id === id)?.label || id || '';
const contextText = (ctx) =>
  ctx ? [ctx.day, slotLabel(ctx.slot)].filter(Boolean).join(' · ') : '';
const localPhoto = (id, index = 0) =>
  '/dishes/' + encodeURIComponent(id) + '-' + (index + 1) + '.webp';
const imgSrc = (d, index = 0) => d?.images?.[index] || localPhoto(d.id, index);
const art = (d, index = 0, lazy = true) =>
  `<img src="${escape(imgSrc(d, index))}" alt="${escape(d.name)}${index === 1 ? ', second view' : ''}" loading="${lazy ? 'lazy' : 'eager'}" decoding="async" data-photo-id="${escape(d.id)}" data-photo-index="${index}" />`;
const brand = () =>
  `<span class="brand"><span class="brand-flower">${icon('bloom', 34)}</span><span>Saffron Table<span class="brand-period">.</span></span></span>`;
const iconButton = (action, label, svg, extra = '') =>
  `<button type="button" class="icon-button" data-action="${action}" aria-label="${escape(label)}" title="${escape(label)}" ${extra}>${icon(svg)}</button>`;
const loading = (msg) =>
  `<div class="loading" role="status"><span></span>${escape(msg)}</div>`;
const errorBlock = (msg, action, label = 'Try again') =>
  `<div class="notice" role="alert">${escape(msg)} ${action ? `<button class="text-button" data-action="${action}">${escape(label)}</button>` : ''}</div>`;
function announce(text) {
  clearTimeout(toastTimer);
  toastBox.textContent = text;
  toastBox.classList.add('visible');
  toastTimer = setTimeout(() => toastBox.classList.remove('visible'), 2600);
}
async function api(path, data) {
  const identityRevision = loadingRevision;
  const response = await fetch('/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
    body:
      data === undefined
        ? undefined
        : JSON.stringify(
            store.user && path !== 'login'
              ? { expectedEmail: store.user.email, ...data }
              : data,
          ),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (
      response.status === 401 &&
      store.user &&
      identityRevision === loadingRevision
    )
      signOutLocal();
    const error = new Error(
      body.error ||
        'The kitchen couldn’t complete that request. Please try again.',
    );
    error.status = response.status;
    throw error;
  }
  return body;
}
async function syncAccountAfterConflict(error, revision) {
  if (error.status !== 409 || revision !== loadingRevision) return;
  const session = await api('me').catch(() => null);
  if (
    !session ||
    revision !== loadingRevision ||
    session.user?.email === store.user?.email
  )
    return;
  signOutLocal();
  if (session.user) attachUser(session.user);
}
function safeGet(key, space = 'localStorage') {
  try {
    return JSON.parse(window[space].getItem(key) || 'null');
  } catch {
    return null;
  }
}
function cartKey() {
  return 'saffron.table.cart.' + store.user.email.toLowerCase();
}
function requestId() {
  return (
    crypto.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('')
  );
}
function bagItems() {
  return Object.entries(store.cart).map(([dishId, quantity]) => ({
    dishId,
    quantity,
  }));
}
let volatileCart = false;
function saveCart() {
  if (!store.user) return;
  try {
    localStorage.setItem(
      cartKey(),
      JSON.stringify({
        items: store.cart,
        orderKey: store.orderKey,
        receipts: store.bagReceipts,
        lastCheckout: store.lastCheckout,
      }),
    );
    volatileCart = false;
  } catch {
    volatileCart = true;
  }
}
function loadCart(reset = false) {
  if (reset) volatileCart = false;
  if (volatileCart) return;
  const saved = safeGet(cartKey());
  if (!saved && !reset) return;
  store.cart = {};
  store.orderKey = saved?.orderKey || null;
  store.lastCheckout = saved?.lastCheckout || null;
  store.bagReceipts = saved?.receipts || {};
  for (const [id, q] of Object.entries(saved?.items || {}))
    if (byId(id) && Number.isInteger(q) && q > 0 && q <= 20) store.cart[id] = q;
}
// Serialize changes from different tabs, and reread the current bag inside the lock.
function withCart(update) {
  const version = loadingRevision;
  const run = () => {
    if (!store.user || version !== loadingRevision) return;
    loadCart();
    return update();
  };
  return navigator.locks?.request
    ? navigator.locks.request(cartKey(), run)
    : Promise.resolve(run());
}
function refreshBag() {
  renderBagCount();
  if (activeDialog?.type === 'bag') renderOverlay();
}
function pendingKey() {
  return cartKey() + '.pending-chat';
}
function savePendingChat(pending) {
  try {
    if (pending) sessionStorage.setItem(pendingKey(), JSON.stringify(pending));
    else sessionStorage.removeItem(pendingKey());
  } catch {}
}
function setContext() {
  const selected = safeGet(cartKey() + '.context', 'sessionStorage');
  if (
    store.days.includes(selected?.day) &&
    store.slots.some((slot) => slot.id === selected.slot)
  ) {
    store.ctx = { day: selected.day, slot: selected.slot };
    return;
  }
  const now = new Date(),
    h = now.getHours();
  const current = store.slots.find((s) =>
    s.startHour < s.endHour
      ? h >= s.startHour && h < s.endHour
      : h >= s.startHour || h < s.endHour,
  );
  store.ctx = {
    day: daysDefault[(now.getDay() + 6) % 7],
    slot: (current || store.slots[0])?.id || 'lunch',
  };
}
function tabTitle() {
  return {
    table: 'Your table',
    menu: 'The menu',
    history: 'Order history',
    admin: 'Kitchen overview',
  }[store.tab];
}
const welcomeFeatureIds = [
  'shakshuka',
  'lemon-chicken-bowl',
  'pistachio-baklava',
];
const featureFallback = [
  { id: 'shakshuka', name: 'Shakshuka', category: 'Breakfast' },
  { id: 'lemon-chicken-bowl', name: 'Lemon chicken bowl', category: 'Bowls' },
  { id: 'pistachio-baklava', name: 'Pistachio baklava', category: 'Desserts' },
];
function feature() {
  return byId(welcomeFeatureIds[heroIndex]) || featureFallback[heroIndex];
}
function featurePhoto() {
  const dish = feature();
  return `<div class="hero-shot" data-swipe="welcome">${art(dish, 0, false)}<div class="hero-fade"></div>
  <div class="hero-caption"><div><h2>${escape(dish.name)}</h2></div>
  <div class="gallery-actions">${iconButton('hero-prev', 'Previous featured dish', 'left')}${iconButton('hero-next', 'Next featured dish', 'right')}</div></div></div>`;
}
function loginField(step, email = '') {
  const name = step === 'name';
  return `<label for="guest-${step}">${name ? 'Your name' : 'Email address'}</label>
    <div class="field"><input id="guest-${step}" name="${step}" type="${name ? 'text' : 'email'}"
      autocomplete="${name ? 'given-name' : 'email'}" maxlength="${name ? 80 : 254}" required
      placeholder="${name ? 'First name' : 'you@example.com'}" value="${escape(name ? '' : email)}" /></div>`;
}

function setLoginStep(form, step, email) {
  form.dataset.step = step;
  el('.login-field', form).innerHTML = loginField(step, email);
  el('.login-address span', form).textContent = email;
  el('.login-details', form).inert = step !== 'name';
  el('.login-errors', form).replaceChildren();
  el('input', form).focus({ preventScroll: true });
}

function welcome() {
  return `<div class="entry-page"><header class="welcome-header"><div class="wrap welcome-toolbar">${brand()}<span class="restaurant-caption">Mediterranean kitchen</span></div></header>
  <main class="welcome-main wrap"><div class="welcome-copy"><h1>Welcome to<br/> your <em>table.</em></h1>
  <p class="welcome-description">Discover Mediterranean dishes that fit your taste, your time, and your appetite.</p>
  <form id="login-form" class="login-form">
    <div class="login-field">${loginField('email')}</div>
    <div class="login-details" inert><div class="login-details-inner">
      <div class="login-step"><span role="img" aria-label="Step 2 of 2"><i></i><i></i></span>Welcome! What should we call you?</div>
      <div class="login-address"><span></span><button type="button" class="text-button" data-action="change-email">Change email</button></div>
    </div></div>
    <div class="login-errors"></div>
    <button class="primary wide" type="submit">Take a seat</button>
  </form>
  </div><div id="welcome-photo" class="welcome-image">${featurePhoto()}</div></main></div>`;
}
const tabs = [
  { id: 'table', label: 'My table', svg: 'chat' },
  { id: 'menu', label: 'Menu', svg: 'menu' },
  { id: 'history', label: 'History', svg: 'history' },
];
function navLinks() {
  const list = store.user?.isAdmin
    ? [...tabs, { id: 'admin', label: 'Admin', svg: 'admin' }]
    : tabs;
  return list
    .map(
      (t) =>
        `<button type="button" data-tab="${t.id}" class="nav-link ${store.tab === t.id ? 'active' : ''}" ${store.tab === t.id ? 'aria-current="page"' : ''}>${icon(t.svg, 18)}<span>${t.label}</span></button>`,
    )
    .join('');
}
function shellHeader() {
  return `<header class="app-bar"><div class="wrap app-toolbar"><button class="bare brand-link" data-tab="table" aria-label="Saffron Table home">${brand()}</button>
  <nav class="desktop-nav" aria-label="Main">${navLinks()}</nav><div class="account-actions">
  <button type="button" data-action="bag" aria-label="Order bag, ${count()} items" class="bag-button">${icon('bag', 19)}<span>Bag</span><b>${count()}</b></button>
  <button type="button" class="avatar" data-action="profile" aria-label="Account for ${escape(store.user.name)}" title="Account">${escape(store.user.name.trim()[0]?.toUpperCase() || 'G')}</button></div></div></header>`;
}
function contexts() {
  const select = (iconName, label, id, options, current) =>
    `<label class="context-field"><span class="context-icon">${icon(iconName, 18)}</span><span class="context-in"><small>${label}</small><span class="select-wrap"><select aria-label="${label}" data-context="${id}">${options.map((o) => `<option value="${escape(o.id)}" ${o.id === current ? 'selected' : ''}>${escape(o.label)}</option>`).join('')}</select>${icon('down', 15)}</span></span></label>`;
  return `<div class="contexts" aria-label="Order context">${select(
    'calendar',
    'Day',
    'day',
    store.days.map((id) => ({ id, label: id })),
    store.ctx.day,
  )}${select('clock', 'Time', 'slot', store.slots, store.ctx.slot)}</div>`;
}
function card(d, index = 0) {
  return `<article class="dish-card" style="--entry:${Math.min(index, 5)}"><button type="button" class="dish-image" data-dish="${escape(d.id)}" aria-label="View ${escape(d.name)} and photos">${art(d, 0, index > 2)}<span class="expand-hint">${icon('expand', 16)}</span></button>
  <div class="dish-info"><div class="dish-category">${escape(d.category)} · ${kcal(d.calories)}</div><button class="dish-title bare" data-dish="${escape(d.id)}">${escape(d.name)}</button>
  <p>${escape(d.description || (d.ingredients || []).slice(0, 4).join(', '))}</p><div class="dish-bottom"><strong>${price(d.price)}</strong><button type="button" class="add-button" data-add="${escape(d.id)}" aria-label="Add ${escape(d.name)} to your bag">${icon('plus', 16)}<span>Add</span></button></div></div></article>`;
}
const occasions = {
  breakfast: ['Good morning', 'breakfast'],
  lunch: ['Hello', 'lunch'],
  afternoon: ['Good afternoon', 'an afternoon bite'],
  dinner: ['Good evening', 'dinner'],
  late: ['Hello', 'a late-night bite'],
};
const prompts = ['Surprise me', 'Something under $20', 'A vegetarian option'];

function chatDishGroup(ids, reasons, eager = false) {
  const dishes = ids.map(byId).filter(Boolean);
  if (!dishes.length) return '';
  return `<div class="chat-dishes" aria-label="Suggested dishes">${dishes
    .map((d) => {
      const id = escape(d.id),
        name = escape(d.name);
      return `<article class="chat-dish" data-suggested-id="${id}">
      <button type="button" class="chat-dish-detail" data-dish="${id}" data-pick-reason="${escape(reasons?.[d.id])}" aria-label="View ${name} and photos">
        <span class="chat-photo">${art(d, 0, !eager)}<span class="chat-expand">${icon('expand', 15)}</span></span>
        <span class="chat-dish-name">${name}</span><small class="chat-calories">${kcal(d.calories)}</small>
      </button>
      <div class="chat-dish-foot"><strong class="chat-price">${price(d.price)}</strong><button type="button" class="chat-add" data-add="${id}" aria-label="Add ${name} to your bag">${icon('plus', 16)}</button></div>
    </article>`;
    })
    .join('')}</div>`;
}

function starterPicks() {
  if (store.recStatus === 'loading' || (!store.recs && !store.recError))
    return loading('Finding a few dishes for you…');
  if (store.recError) return errorBlock(store.recError, 'retry-picks');
  const cards = chatDishGroup(
    store.recs.dishIds || [],
    store.recs.reasons,
    true,
  );
  if (!cards)
    return '<p class="no-starter-picks">I couldn’t find a dish for your current preferences. What would you like to change?</p>';
  return `<h3>Picked for you</h3>${cards}`;
}

function welcomeQuestion() {
  const offer = store.recStatus === 'ready' && store.recs?.openingOffer;
  if (offer) return `<p data-opening-dish="${escape(offer.dishId)}">${escape(offer.text)}</p>`;
  const [, meal] = occasions[store.ctx.slot] || ['Hello', 'a meal'];
  const question = meal.startsWith('a')
    ? `What sounds good for ${meal} this ${escape(store.ctx.day)}?`
    : `What sounds good for ${escape(store.ctx.day)} ${meal}?`;
  return `<p>${question}</p>`;
}
function welcomeMessage() {
  const name = escape(store.user.name.trim().split(/\s+/)[0]);
  const [greeting] = occasions[store.ctx.slot] || ['Hello'];
  return `<section class="hello" aria-label="Welcome from Saffron">
    <div class="assistant-signature"><span class="signature-icon">${icon('bloom', 18)}</span>Saffron</div>
    <h2>${greeting}, <em>${name}.</em></h2>${welcomeQuestion()}
    <div class="starter-picks">${starterPicks()}</div>
    <div class="suggested" aria-label="Suggested messages">${prompts.map((p) => `<button type="button" data-prompt="${escape(p)}">${escape(p)}</button>`).join('')}</div>
    </section>`;
}

function chatMessage(m) {
  const mine = m.role === 'user';
  const previous =
    m.context &&
    (m.context.day !== store.ctx.day || m.context.slot !== store.ctx.slot);
  const contextLabel = previous ? ' · ' + escape(contextText(m.context)) : '';
  let messageText = m.text;
  if (!mine && ['add', 'edit'].includes(m.bagAction?.type)) {
    if (Object.hasOwn(store.bagReceipts, m.requestId)) {
      messageText = store.bagReceipts[m.requestId] || m.text;
    } else if (m.bagAction.type === 'edit') {
      messageText = 'You requested a bag change on an earlier visit.';
    } else {
      const dish = byId(m.bagAction.dishId);
      messageText = dish
        ? 'You chose ' + dish.name + ' on an earlier visit.'
        : 'You selected a dish earlier.';
    }
  }
  return `<div class="message ${mine ? 'mine' : 'theirs'}">
    <span class="message-label">${mine ? '' : `<span class="signature-icon">${icon('bloom', 15)}</span>`}${mine ? 'You' : 'Saffron'}${contextLabel}</span>
    <div class="message-text">${escape(messageText)}</div>
    ${!mine && m.bagAction ? `<button type="button" class="reply-bag" data-action="bag">${icon('bag', 16)} View bag</button>` : mine ? '' : chatDishGroup(m.dishIds || [], m.reasons, m === store.messages.at(-1))}
    </div>`;
}

function chatContents() {
  const opening = store.chatLoaded && !store.messages.length;
  return `<div class="thread-content">
    ${!store.chatLoaded && !store.chatError ? loading('Opening conversation…') : ''}
    ${opening ? welcomeMessage() : store.messages.map(chatMessage).join('')}
    ${store.chatSending ? `<div class="thinking" role="status"><i></i><i></i><i></i><span>Saffron is thinking</span></div>` : ''}
    ${store.chatError ? errorBlock(store.chatError, store.chatLoaded ? 'retry-chat' : 'retry-history-chat', store.chatLoaded && lastChat ? 'Retry message' : 'Reload chat') : ''}
    </div>`;
}

function tablePage() {
  return `<section class="chat-panel" aria-label="Table assistant">
    <header class="chat-head"><h1>My <em>table.</em></h1>${contexts()}<div class="chat-actions">
    <button type="button" class="chat-tool" data-action="memory" aria-label="Taste memory">${icon('memory', 16)}<span>Taste memory</span></button>
    <button type="button" class="chat-tool" data-action="new-chat" aria-label="Start a new chat" ${!store.chatLoaded || !store.messages.length || store.chatSending ? 'disabled' : ''}>${icon('edit', 16)}<span>New chat</span></button>
    </div></header>
    <div class="chat-log" id="chat-log" role="log" aria-label="Table conversation" aria-live="polite" aria-relevant="additions text">${chatContents()}</div>
    <div class="chat-input-area"><form id="chat-form" class="composer"><textarea id="chat-input" rows="1" maxlength="1600" placeholder="Ask your table assistant…" aria-label="Message your table assistant">${escape(store.draft)}</textarea>
    <button class="send" type="submit" aria-label="Send message" ${store.chatSending || !store.chatLoaded || !store.draft.trim() ? 'disabled' : ''}>${icon('send', 20)}</button></form></div></section>`;
}

function menuPage() {
  const categories = ['All', ...new Set(store.menu.map((d) => d.category))],
    dishes = store.menu.filter(
      (d) =>
        store.catalogFilter === 'All' || d.category === store.catalogFilter,
    );
  return `<div class="page-head"><div><h1>The <em>menu.</em></h1></div>${contexts()}</div>
  <div class="filter-row" aria-label="Menu categories">${categories.map((c) => `<button class="filter ${store.catalogFilter === c ? 'selected' : ''}" aria-pressed="${store.catalogFilter === c}" data-category="${escape(c)}">${escape(c === 'All' ? 'All dishes' : c)}</button>`).join('')}</div>
  <div class="menu-count">${dishes.length} ${dishes.length === 1 ? 'dish' : 'dishes'}</div><div class="menu-grid">${dishes.map((d, i) => card(d, i)).join('')}</div>`;
}
function historyPage() {
  const orders = store.history;
  return `<div class="page-head"><div><h1>Order <em>history.</em></h1></div></div>
  ${
    store.historyError
      ? errorBlock(store.historyError, 'retry-orders')
      : !orders
        ? loading('Opening your orders…')
        : !orders.length
          ? `<div class="empty">${icon('receipt', 36)}<h2>Your first order starts here.</h2><p>Confirmed orders will appear here with the dishes, day, time, and total.</p><button class="primary" data-tab="menu">Explore the menu</button></div>`
          : `<div class="orders-grid">${orders
              .map(
                (
                  o,
                ) => `<article class="order-record"><div class="order-record-head"><div><span class="eyebrow">${escape(dateFmt.format(new Date(o.createdAt)))}</span><h2>${escape(contextText(o.context))}</h2></div><strong>${price(o.total)}</strong></div>
  ${o.totalCalories != null ? `<p>Estimated total · ${kcal(o.totalCalories)}</p>` : ''}
  <div class="order-lines">${o.items
    .map((it) => {
      const d = byId(it.dishId);
      return `<div class="order-line">${d ? `<button class="order-thumb" data-dish="${escape(d.id)}" aria-label="View ${escape(d.name)}">${art(d)}</button>` : ''}<span>${escape(it.name)}<small>Qty ${it.quantity}${it.unitCalories != null ? ` · ${kcal(it.unitCalories * it.quantity)}` : ''}</small></span><b>${price(it.unitPrice * it.quantity)}</b></div>`;
    })
    .join('')}</div></article>`,
              )
              .join('')}</div>`
  }`;
}
function adminPage() {
  const a = store.admin;
  return `<div class="page-head"><div><h1>Kitchen <em>overview.</em></h1></div><button class="outline" data-action="retry-admin">${icon('reset', 16)} Refresh</button></div>
  ${
    store.adminError
      ? errorBlock(store.adminError, 'retry-admin')
      : !a
        ? loading('Opening order totals…')
        : `<section class="stats"><div><small>Confirmed orders</small><strong>${a.orderCount}</strong></div><div><small>Demo sales</small><strong>${price(a.revenue)}</strong></div><div><small>Average order</small><strong>${price(a.averageOrder)}</strong></div></section>
  <div class="admin-grid"><section class="admin-section"><h2>Most ordered dishes</h2>${
    a.topDishes.length
      ? a.topDishes
          .map((t) => {
            const d = byId(t.dishId);
            return `<div class="order-line">${d ? `<span class="order-thumb">${art(d)}</span>` : ''}<span>${escape(t.name)}</span><b>${Number(t.quantity)} sold</b></div>`;
          })
          .join('')
      : '<p>Confirmed orders will populate this list.</p>'
  }</section>
  <section class="admin-section"><h2>Orders by time</h2>${a.bySlot.length ? a.bySlot.map((t) => `<div class="slot-stat"><span>${escape(slotLabel(t.slot))}</span><b>${Number(t.count)}</b></div>`).join('') : '<p>No orders yet.</p>'}</section></div>`
  }`;
}
function render() {
  if (app.contains(toastBox)) document.body.append(toastBox);
  app.classList.toggle(
    'table-view',
    Boolean(store.user && store.tab === 'table'),
  );
  if (!store.initialized) {
    app.innerHTML = `<main class="boot">${brand()}${loading('Setting your table…')}</main>`;
    return;
  }
  if (!store.user) {
    app.innerHTML = welcome();
    return;
  }
  const page = {
    table: tablePage,
    menu: menuPage,
    history: historyPage,
    admin: adminPage,
  }[store.tab]();
  app.innerHTML = `${shellHeader()}<main class="wrap app-main" id="main-content" aria-label="${escape(tabTitle())}">${page}</main>
  <nav class="mobile-nav" aria-label="Mobile navigation">${navLinks()}</nav>`;
  if (store.tab === 'table') {
    el('.chat-input-area').prepend(toastBox);
    positionChat();
  }
}
function positionChat() {
  const log = el('#chat-log');
  if (!log) return;
  // Align the top of a long new reply with the top of the reading area.
  const latest = Array.from(log.querySelectorAll('.message')).at(-1);
  log.scrollTop = !store.messages.length
    ? 0
    : latest && latest.clientHeight > log.clientHeight
      ? latest.getBoundingClientRect().top -
        log.getBoundingClientRect().top +
        log.scrollTop
      : log.scrollHeight;
}
function renderChat(follow = false, arrivingReply = null) {
  const log = el('#chat-log');
  if (!log) return;
  const previousTop = log.scrollTop;
  const atEnd = log.scrollHeight - previousTop - log.clientHeight < 40;
  const thinking = arrivingReply && el('.thinking', log);
  if (thinking) {
    // Keep the existing transcript and its focused controls in place.
    thinking.insertAdjacentHTML('beforebegin', chatMessage(arrivingReply));
    thinking.previousElementSibling.classList.add('reply-arriving');
    thinking.remove();
  } else {
    log.innerHTML = chatContents();
  }
  if (follow || atEnd || !store.messages.length) positionChat();
  else log.scrollTop = previousTop;
  const input = el('#chat-input');
  if (input.value !== store.draft) input.value = store.draft;
  el('#chat-form .send').disabled =
    store.chatSending || !store.chatLoaded || !store.draft.trim();
  el('[data-action="new-chat"]', app).disabled =
    store.chatSending || !store.chatLoaded || !store.messages.length;
}
function renderPicks() {
  const picks = el('.starter-picks');
  if (picks) {
    el('.hello > p').outerHTML = welcomeQuestion();
    picks.innerHTML = starterPicks();
  }
}
function renderBagCount() {
  const b = el('.bag-button');
  if (b) {
    b.setAttribute('aria-label', 'Order bag, ' + count() + ' items');
    el('b', b).textContent = count();
  }
}
function tab(id) {
  if (
    !store.user ||
    (!tabs.some((t) => t.id === id) && !(id === 'admin' && store.user.isAdmin))
  )
    return;
  closeOverlay(true);
  store.tab = id;
  if (id === 'history') fetchOrders();
  if (id === 'admin') fetchAdmin();
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
let lastChat = null;
async function requestRecs() {
  const version = ++recRevision;
  store.recStatus = 'loading';
  store.recError = '';
  renderPicks();
  try {
    const rec = await api('recommend', { context: { ...store.ctx } });
    if (version !== recRevision || !store.user) return;
    store.recs = rec;
    store.recStatus = 'ready';
  } catch (e) {
    if (version !== recRevision || !store.user) return;
    store.recError = e.message;
    store.recStatus = 'failed';
  }
  renderPicks();
  if (activeDialog?.type === 'memory') renderOverlay();
}
async function fetchChat() {
  const version = loadingRevision;
  store.chatError = '';
  store.chatLoaded = false;
  renderChat();
  try {
    const data = await api('chat');
    if (version !== loadingRevision) return;
    store.messages = data.messages || [];
    store.chatLoaded = true;
    const pending = safeGet(pendingKey(), 'sessionStorage');
    if (
      pending?.body?.expectedEmail === store.user.email &&
      pending.body.requestId &&
      pending.body.text
    ) {
      lastChat = pending;
      await sendChat(pending.body.text, 'restore');
      return;
    }
  } catch (e) {
    if (version !== loadingRevision) return;
    store.chatError = e.message;
  }
  renderChat();
}
function createChatRequest(text) {
  loadCart();
  const group = Array.from(
    document.querySelectorAll('#chat-log .chat-dishes'),
  ).at(-1);
  const displayedDishIds = Array.from(
    group?.querySelectorAll('[data-suggested-id]') || [],
    (card) => card.dataset.suggestedId,
  );
  return {
    lastCheckout: store.lastCheckout,
    body: {
      requestId: requestId(),
      text,
      context: { ...store.ctx },
      displayedDishIds,
      openingDishId: el('.hello [data-opening-dish]')?.dataset.openingDish,
      bagItems: bagItems(),
      bagEditVersion: 1,
      expectedEmail: store.user.email,
    },
  };
}
function applyChatAction({ body, lastCheckout }, response) {
  const action = response.bagAction;
  if (!['add', 'edit'].includes(action?.type)) return;
  return withCart(() => {
    if (Object.hasOwn(store.bagReceipts, body.requestId)) return;
    const dish = byId(action.dishId);
    const before =
      body.bagItems.find((item) => item.dishId === action.dishId)?.quantity ||
      0;
    const now = store.cart[action.dishId] || 0;
    let note = '';
    if (store.lastCheckout !== lastCheckout || store.checkingOut) {
      note =
        'Checkout changed your bag while we were chatting. Would you like to choose something for your next order?';
    } else if (action.type === 'edit') {
      const unchanged = body.bagItems.length === Object.keys(store.cart).length &&
        body.bagItems.every(({ dishId, quantity }) => store.cart[dishId] === quantity);
      const items = action.items;
      if (!unchanged) {
        note = 'Your bag changed while I was replying. Please send the edit again for your current bag.';
      } else if (!Array.isArray(items) ||
        items.some((item) => !byId(item?.dishId) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) ||
        new Set(items.map((item) => item.dishId)).size !== items.length) {
        note = 'I couldn’t apply that bag change. Please try again.';
      } else {
        store.cart = Object.fromEntries(items.map(({ dishId, quantity }) => [dishId, quantity]));
        store.orderKey = null;
      }
    } else if (
      !dish ||
      !Number.isInteger(action.quantity) ||
      action.quantity < 1
    ) {
      note = 'I couldn’t add that selection. Which dish would you like?';
    } else if (now < before) {
      note =
        'I see you adjusted ' +
        dish.name +
        ' in your bag. Would you like anything else?';
    } else if (now >= before + action.quantity) {
      note =
        dish.name + ' is already in your bag. Would you like anything else?';
    } else if (before + action.quantity > 20) {
      note =
        'You can add up to 20 of each dish. How many ' +
        dish.name +
        ' would you like?';
    } else {
      store.cart[dish.id] = before + action.quantity;
      store.orderKey = null;
    }
    store.bagReceipts[body.requestId] = note;
    // The active transcript retains 60 turns; older receipts can expire.
    store.bagReceipts = Object.fromEntries(
      Object.entries(store.bagReceipts).slice(-120),
    );
    saveCart();
    refreshBag();
  });
}
async function sendChat(text, delivery = 'new') {
  text = String(text || '')
    .trim()
    .slice(0, 1600);
  if (!text || store.chatSending || !store.chatLoaded || !store.user) return;
  // A transport error can arrive after the server saved the reply. Resolve
  // that same request before interpreting another message or changing the bag.
  if (lastChat && delivery === 'new') {
    announce('Retry your last message first, or start a new chat.');
    return;
  }
  const request = lastChat || createChatRequest(text);
  const { body } = request;
  const conversation = delivery === 'restore' ? null : el('#chat-log');
  const dialogAtSend = dialogRevision;
  let arrivingReply = null;
  store.chatSending = true;
  store.chatError = '';
  store.draft = '';
  const version = loadingRevision;
  if (
    !store.messages.some(
      (m) => m.role === 'user' && m.requestId === body.requestId,
    )
  ) {
    store.messages.push({
      role: 'user',
      text: body.text,
      context: body.context,
      requestId: body.requestId,
    });
  }
  lastChat = request;
  savePendingChat(request);
  renderChat(true);
  try {
    const r = await api('chat', body);
    if (version !== loadingRevision) return;
    if (r.requestId !== body.requestId)
      throw new Error(
        'I couldn’t verify that reply. Please retry your message.',
      );
    await applyChatAction(request, r);
    if (version !== loadingRevision) return;
    const reply = {
      role: 'assistant',
      text: r.reply,
      dishIds: r.dishIds || [],
      reasons: r.reasons || {},
      context: body.context,
      requestId: body.requestId,
      bagAction: r.bagAction || null,
      offerDishId: r.offerDishId || null,
    };
    const previous = store.messages.findIndex(
      (m) => m.role === 'assistant' && m.requestId === body.requestId,
    );
    if (previous < 0) store.messages.push(reply);
    else store.messages[previous] = reply;
    lastChat = null;
    savePendingChat(null);
    if (
      body.context.day === store.ctx.day &&
      body.context.slot === store.ctx.slot
    ) {
      ++recRevision;
      store.recs = {
        dishIds: r.dishIds || [],
        reasons: r.reasons || {},
        memorySummary: r.memorySummary || [],
      };
      store.recError = '';
      store.recStatus = 'ready';
      renderPicks();
      if (activeDialog?.type === 'memory') renderOverlay();
      if (previous < 0 && conversation?.isConnected && !document.hidden)
        arrivingReply = reply;
    }
  } catch (e) {
    if (version === loadingRevision) {
      if (e.status === 400 || e.status === 409) {
        lastChat = null;
        savePendingChat(null);
        store.messages = store.messages.filter(
          (m) => m.requestId !== body.requestId || m.role !== 'user',
        );
      }
      store.chatError = e.message;
      await syncAccountAfterConflict(e, version);
    }
  } finally {
    if (version === loadingRevision) {
      store.chatSending = false;
      renderChat(false, arrivingReply);
      if (
        arrivingReply?.bagAction?.type === 'review' &&
        dialogAtSend === dialogRevision &&
        !modal.open &&
        !store.checkingOut
      ) {
        loadCart();
        if (count() && store.lastCheckout === request.lastCheckout) {
          // Closing the dialog returns the diner to this turn's bag button.
          el('.reply-arriving .reply-bag', conversation)?.focus({
            preventScroll: true,
          });
          openBag();
        }
      }
    }
  }
}
async function newChat() {
  if (store.chatSending) return;
  const version = loadingRevision;
  const previousDraft = store.draft;
  store.chatSending = true;
  renderChat();
  try {
    await api('chat/new', {});
    if (version !== loadingRevision) return;
    store.messages = [];
    if (store.draft === previousDraft) store.draft = '';
    store.chatError = '';
    lastChat = null;
    savePendingChat(null);
    requestRecs();
  } catch (e) {
    if (version === loadingRevision) announce(e.message);
  } finally {
    if (version === loadingRevision) {
      store.chatSending = false;
      renderChat();
    }
  }
}
async function fetchOrders() {
  const v = ++ordersRevision,
    u = loadingRevision;
  store.historyError = '';
  try {
    const r = await api('orders');
    if (v !== ordersRevision || u !== loadingRevision) return;
    store.history = r.orders || [];
  } catch (e) {
    if (v !== ordersRevision || u !== loadingRevision) return;
    store.historyError = e.message;
  }
  if (store.tab === 'history' && store.user) render();
}
async function fetchAdmin() {
  const v = loadingRevision;
  store.adminError = '';
  try {
    const r = await api('admin');
    if (v !== loadingRevision) return;
    store.admin = r;
  } catch (e) {
    if (v !== loadingRevision) return;
    store.adminError = e.message;
  }
  if (store.tab === 'admin' && store.user) render();
}
function attachUser(user) {
  ++loadingRevision;
  store.user = user;
  store.tab = 'table';
  store.history = null;
  store.historyError = '';
  store.admin = null;
  store.adminError = '';
  store.recs = null;
  store.messages = [];
  store.chatSending = false;
  store.chatLoaded = false;
  store.chatError = '';
  store.catalogFilter = 'All';
  store.draft = '';
  lastChat = null;
  setContext();
  loadCart(true);
  requestRecs();
  fetchChat();
  render();
}
function signOutLocal() {
  ++loadingRevision;
  ++recRevision;
  store.user = null;
  store.cart = {};
  store.orderKey = null;
  store.showSuccess = null;
  store.checkingOut = false;
  closeOverlay(true);
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}
async function boot() {
  render();
  try {
    const [menu, session] = await Promise.all([api('menu'), api('me')]);
    store.menu = menu.menu;
    store.days = menu.days || daysDefault;
    store.slots = menu.slots;
    store.initialized = true;
    if (session.user) attachUser(session.user);
    else render();
  } catch (e) {
    app.innerHTML = `<main class="boot">${brand()}${errorBlock(e.message, 'reload', 'Reload app')}</main>`;
  }
}

function changeCart(id, delta) {
  if (!store.user || store.checkingOut || !byId(id)) return;
  return withCart(() => {
    const current = store.cart[id] || 0;
    const newCount = Math.max(0, Math.min(20, current + delta));
    if (newCount === current) {
      if (current === 20) announce('Maximum 20 of each dish per order.');
      return;
    }
    if (newCount) store.cart[id] = newCount;
    else delete store.cart[id];
    store.orderKey = null;
    saveCart();
    refreshBag();
    if (activeDialog?.type !== 'bag' && delta > 0)
      announce(byId(id).name + ' added to your bag');
  });
}
function closeOverlay(immediate = false) {
  clearTimeout(successTimer);
  clearTimeout(closeTimer);
  if (!modal.open) {
    activeDialog = null;
    return;
  }
  if (store.checkingOut && !immediate) return;
  const shut = () => {
    if (modal.open) modal.close();
    activeDialog = null;
    modal.className = '';
    modal.innerHTML = '';
    document.body.classList.remove('modal-open');
  };
  if (
    immediate ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    shut();
    return;
  }
  modal.classList.add('leaving');
  closeTimer = setTimeout(shut, 155);
}
function showOverlay(type, extra = {}) {
  ++dialogRevision;
  clearTimeout(closeTimer);
  clearTimeout(successTimer);
  modal.classList.remove('leaving');
  activeDialog = { type, ...extra };
  if (type === 'dish') photoIndex = 0;
  renderOverlay();
  if (!modal.open) {
    modal.showModal();
    document.body.classList.add('modal-open');
  }
  const initial = el('[data-initial-focus]', modal) || el('.modal-x', modal);
  if (initial) initial.focus({ preventScroll: true });
}
function xButton() {
  return `<button class="icon-button modal-x" type="button" data-action="close-modal" aria-label="Close">${icon('x', 20)}</button>`;
}
function dishDialog(id) {
  const d = byId(id);
  if (!d) return '';
  const tags = (d.tags || []).filter((tag) =>
    ['vegetarian', 'vegan', 'gluten-free', 'pescatarian'].includes(
      String(tag).toLowerCase(),
    ),
  );
  const imgs = Array.isArray(d.images) && d.images.length ? d.images.length : 2;
  const why = activeDialog.reason ?? store.recs?.reasons?.[id];
  return `<div class="dish-dialog"><div class="gallery" data-swipe="dish">${art(d, photoIndex, false)}${xButton()}
  ${imgs > 1 ? `<div class="gallery-controls">${iconButton('photo-prev', 'Previous photo', 'left')}<span>${photoIndex + 1} / ${imgs}</span>${iconButton('photo-next', 'Next photo', 'right')}</div>` : ''}</div>
  <div class="dialog-body dish-dialog-info"><div class="eyebrow">${escape(d.category)}</div><div class="dish-dialog-heading"><h2 id="dialog-title">${escape(d.name)}</h2><strong>${price(d.price)}</strong></div>
  <p>${escape(d.description)}</p><div class="tags">${tags.map((tag) => `<span>${icon('leaf', 13)} ${escape(tag)}</span>`).join('')}<span>${['Mild', 'Light spice', 'Medium spice', 'Spicy'][d.spice] || 'Mild'}</span></div>
  <dl class="dish-facts"><div><dt>Estimated calories per serving</dt><dd>${kcal(d.calories)}</dd></div><div><dt>Ingredients</dt><dd>${escape((d.ingredients || []).join(', '))}</dd></div><div><dt>Allergens</dt><dd>${escape((d.allergens || []).join(', ') || 'None listed')}</dd></div></dl>
  ${why ? `<div class="why-box">${icon('memory', 17)}<div><strong>Why this dish?</strong><p>${escape(why)}</p></div></div>` : ''}
  <button class="primary wide" data-action="add-dialog" data-id="${escape(id)}">${icon('bag', 18)} Add to bag · ${price(d.price)}</button></div></div>`;
}
function bagDialog() {
  if (store.showSuccess) {
    const order = store.showSuccess;
    return `<div class="dialog-body success-panel">${xButton()}<div class="success-seal">${icon('check', 32)}</div><div class="eyebrow">Order confirmed</div><h2 id="dialog-title">You’re all set.</h2><p>Your ${price(order.total)} demo order is in your history.</p><button class="primary" data-tab="history">View order history</button></div>`;
  }
  const entries = Object.entries(store.cart).filter(([id]) => byId(id));
  return `<div class="dialog-body bag-dialog">${xButton()}<h2 id="dialog-title">Your <em>bag.</em></h2>
  ${
    entries.length
      ? `<p class="bag-context">${icon('clock', 16)} ${escape(contextText(store.ctx))}</p><div class="bag-lines">${entries
          .map(([id, q]) => {
            const d = byId(id);
            return `<div class="bag-line"><span class="order-thumb">${art(d)}</span><div><strong>${escape(d.name)}</strong><small>${price(d.price)} · ${kcal(d.calories)} each</small><div class="quantity"><button data-subtract="${escape(id)}" aria-label="Remove one ${escape(d.name)}" ${store.checkingOut ? 'disabled' : ''}>${icon('minus', 13)}</button><span>${q}</span><button data-add="${escape(id)}" aria-label="Add one ${escape(d.name)}" ${store.checkingOut || q >= 20 ? 'disabled' : ''}>${icon('plus', 13)}</button></div></div><b>${price(d.price * q)}</b></div>`;
          })
          .join('')}</div>
  <div class="order-total"><span>Estimated calories</span><strong>${kcal(entries.reduce((sum, [id, q]) => sum + byId(id).calories * q, 0))}</strong></div>
  <div class="order-total"><span>Total</span><strong>${price(total())}</strong></div><p class="demo-note">Demo checkout. No payment will be taken.</p>
  ${activeDialog.error ? errorBlock(activeDialog.error) : ''}
  <button class="primary wide" data-action="confirm-order" ${store.checkingOut ? 'disabled' : ''}>${icon('check', 17)} ${store.checkingOut ? 'Confirming order…' : 'Confirm demo order'}</button>`
      : `<div class="empty bag-empty">${icon('bag', 32)}<h3>Your bag is empty.</h3><p>Choose something from the kitchen to start your order.</p><button class="primary" data-tab="menu">Browse menu</button></div>`
  }</div>`;
}
function profileDialog() {
  return `<div class="dialog-body">${xButton()}<h2 id="dialog-title">Your <em>account.</em></h2>
  <div class="profile-card"><span class="avatar profile-avatar">${escape(store.user.name.trim()[0]?.toUpperCase() || 'G')}</span><div><strong>${escape(store.user.name)}</strong><small>${escape(store.user.email)}</small></div></div>
  <div class="account-list"><button data-action="memory">${icon('memory', 19)} Taste memory ${icon('right', 16)}</button><button data-tab="history">${icon('history', 19)} Order history ${icon('right', 16)}</button>${store.user.isAdmin ? `<button data-tab="admin">${icon('admin', 19)} Kitchen overview ${icon('right', 16)}</button>` : ''}<button data-action="logout">${icon('logout', 19)} Sign out</button></div></div>`;
}
function memoryDialog() {
  const notes = store.recs?.memorySummary || [];
  return `<div class="dialog-body">${xButton()}<div class="eyebrow"><span></span> ${escape(store.user.name)}’s table</div><h2 id="dialog-title">Taste <em>memory.</em></h2>
  <p>${escape(contextText(store.ctx))}</p>
  ${
    store.recError
      ? errorBlock('Your taste memory could not be loaded.', 'retry-memory')
      : notes.length
        ? `<ul class="memory-list">${notes.map((note) => `<li>${icon('leaf', 17)}<span>${escape(note)}</span></li>`).join('')}</ul>`
        : `<div class="memory-empty">${icon('memory', 24)}<p>${store.recStatus === 'loading' ? 'Looking up your tastes…' : 'Your preferences and confirmed orders will help personalize future visits.'}</p></div>`
  }</div>`;
}
function renderOverlay() {
  if (!activeDialog) return;
  const key = document.activeElement?.closest('button')?.outerHTML;
  modal.className =
    'overlay ' + (activeDialog.type === 'dish' ? 'photo-modal' : '');
  modal.innerHTML =
    activeDialog.type === 'dish'
      ? dishDialog(activeDialog.id)
      : activeDialog.type === 'bag'
        ? bagDialog()
        : activeDialog.type === 'profile'
          ? profileDialog()
          : activeDialog.type === 'memory'
            ? memoryDialog()
            : `<div class="dialog-body">${xButton()}<h2 id="dialog-title">Start a new chat?</h2><p>Your taste memory and order history stay with you.</p><div class="dialog-actions"><button class="outline" data-action="close-modal">Keep chatting</button><button class="primary" data-action="new-chat-confirm">Start new chat</button></div></div>`;
  if (key && modal.open)
    [...modal.querySelectorAll('button')]
      .find((b) => b.outerHTML === key)
      ?.focus({ preventScroll: true });
}
function stepPhoto(direction) {
  if (activeDialog?.type !== 'dish') return;
  const n = byId(activeDialog.id)?.images?.length || 2;
  photoIndex = (photoIndex + direction + n) % n;
  renderOverlay();
}
function stepHero(direction) {
  heroIndex =
    (heroIndex + direction + welcomeFeatureIds.length) %
    welcomeFeatureIds.length;
  const p = el('#welcome-photo');
  if (p) p.innerHTML = featurePhoto();
}
async function confirmOrder() {
  if (!store.user || !count() || store.checkingOut) return;
  const v = loadingRevision;
  const context = { ...store.ctx };
  const reviewedItems = bagItems();
  store.checkingOut = true;
  activeDialog.error = '';
  renderOverlay();
  try {
    const order = await withCart(async () => {
      if (
        !count() ||
        reviewedItems.length !== Object.keys(store.cart).length ||
        reviewedItems.some((item) => store.cart[item.dishId] !== item.quantity)
      )
        throw new Error(
          'Your bag changed. Please review it before confirming.',
        );
      store.orderKey ||= requestId();
      saveCart();
      const result = await api('orders', {
        context,
        items: bagItems(),
        requestId: store.orderKey,
      });
      if (v !== loadingRevision) return;
      store.cart = {};
      store.lastCheckout = result.order.id;
      store.orderKey = null;
      saveCart();
      return result.order;
    });
    if (v !== loadingRevision) return;
    store.checkingOut = false;
    store.showSuccess = order;
    renderBagCount();
    if (store.history)
      store.history = [
        order,
        ...store.history.filter((o) => o.id !== order.id),
      ];
    requestRecs();
    if (store.tab === 'history' || store.tab === 'admin') tab(store.tab);
    showOverlay('bag');
    successTimer = setTimeout(() => {
      if (activeDialog?.type === 'bag' && store.showSuccess) closeOverlay();
    }, 4500);
  } catch (e) {
    if (v === loadingRevision) {
      store.checkingOut = false;
      renderBagCount();
      if (activeDialog?.type === 'bag') activeDialog.error = e.message;
      renderOverlay();
      await syncAccountAfterConflict(e, v);
    }
  }
}
function openBag() {
  store.showSuccess = null;
  showOverlay('bag');
}
document.addEventListener('click', (event) => {
  const b = event.target.closest('button');
  if (!b || b.disabled) return;
  const data = b.dataset;
  if (data.tab) {
    tab(data.tab);
    return;
  }
  if (data.category) {
    store.catalogFilter = data.category;
    render();
    el('[data-category="' + CSS.escape(data.category) + '"]')?.focus({
      preventScroll: true,
    });
    return;
  }
  if (data.dish) {
    showOverlay('dish', { id: data.dish, reason: data.pickReason });
    return;
  }
  if (data.add) {
    changeCart(data.add, 1);
    return;
  }
  if (data.subtract) {
    changeCart(data.subtract, -1);
    return;
  }
  if (data.prompt) {
    sendChat(data.prompt);
    return;
  }
  switch (data.action) {
    case 'hero-prev':
      stepHero(-1);
      break;
    case 'hero-next':
      stepHero(1);
      break;
    case 'photo-prev':
      stepPhoto(-1);
      break;
    case 'photo-next':
      stepPhoto(1);
      break;
    case 'bag':
      openBag();
      break;
    case 'profile':
      showOverlay('profile');
      break;
    case 'memory':
      requestRecs();
      showOverlay('memory');
      break;
    case 'add-dialog':
      changeCart(data.id, 1);
      closeOverlay();
      break;
    case 'new-chat':
      if (store.messages.length) showOverlay('new-chat');
      else newChat();
      break;
    case 'new-chat-confirm':
      closeOverlay(true);
      newChat();
      break;
    case 'confirm-order':
      confirmOrder();
      break;
    case 'close-modal':
      closeOverlay();
      break;
    case 'retry-chat':
      if (lastChat) sendChat(lastChat.body.text, 'retry');
      else fetchChat();
      break;
    case 'retry-history-chat':
      fetchChat();
      break;
    case 'retry-picks':
      requestRecs();
      break;
    case 'retry-memory':
      requestRecs().then(() => {
        if (activeDialog?.type === 'memory') renderOverlay();
      });
      break;
    case 'retry-orders':
      fetchOrders();
      break;
    case 'retry-admin':
      fetchAdmin();
      break;
    case 'reload':
      boot();
      break;
    case 'change-email':
      setLoginStep(b.form, 'email', el('.login-address span', b.form).textContent);
      break;
    case 'logout':
      b.disabled = true;
      api('logout', {})
        .then(signOutLocal)
        .catch((e) => {
          announce(e.message);
          b.disabled = false;
        });
      break;
  }
});
document.addEventListener('submit', async (e) => {
  if (e.target.id === 'chat-form') {
    e.preventDefault();
    sendChat(store.draft);
    return;
  }
  if (e.target.id !== 'login-form') return;
  e.preventDefault();
  const form = e.target;
  if (form.getAttribute('aria-busy') === 'true') return;
  const input = el('input', form);
  const submit = el('[type="submit"]', form);
  const changeEmail = el('[data-action="change-email"]', form);
  const errors = el('.login-errors', form);
  const registering = form.dataset.step === 'name';
  const email = registering
    ? el('.login-address span', form).textContent
    : input.value.trim().toLowerCase();
  const payload = registering ? { email, name: input.value.trim() } : { email };
  errors.replaceChildren();
  form.setAttribute('aria-busy', 'true');
  input.readOnly = true;
  submit.disabled = changeEmail.disabled = true;
  try {
    const result = await api('login', payload);
    if (result.needsName) {
      setLoginStep(form, 'name', email);
    } else {
      attachUser(result.user);
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  } catch (error) {
    errors.innerHTML = errorBlock(error.message);
    input.focus({ preventScroll: true });
  } finally {
    form.removeAttribute('aria-busy');
    input.readOnly = false;
    submit.disabled = changeEmail.disabled = false;
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'chat-input') {
    store.draft = e.target.value;
    el('.send').disabled =
      store.chatSending || !store.chatLoaded || !store.draft.trim();
  }
});
document.addEventListener('change', (e) => {
  const key = e.target.dataset.context;
  if (!['day', 'slot'].includes(key)) return;
  store.ctx = { ...store.ctx, [key]: e.target.value };
  try {
    sessionStorage.setItem(cartKey() + '.context', JSON.stringify(store.ctx));
  } catch {}
  withCart(() => {
    store.orderKey = null;
    saveCart();
  });
  store.recs = null;
  renderChat();
  requestRecs();
});
document.addEventListener('keydown', (e) => {
  if (
    e.key === 'Enter' &&
    e.target.id === 'chat-input' &&
    !e.shiftKey &&
    !e.isComposing
  ) {
    e.preventDefault();
    sendChat(store.draft);
  }
  if (
    activeDialog?.type === 'dish' &&
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
  ) {
    e.preventDefault();
    stepPhoto(e.key === 'ArrowLeft' ? -1 : 1);
  }
});
modal.addEventListener('cancel', (e) => {
  e.preventDefault();
  closeOverlay();
});
modal.addEventListener('click', (e) => {
  if (e.target === modal) {
    const r = modal.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      closeOverlay();
  }
});
let touch = null;
document.addEventListener(
  'touchstart',
  (e) => {
    const area = e.target.closest('[data-swipe]');
    if (!area || e.touches.length !== 1) {
      touch = null;
      return;
    }
    touch = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      area: area.dataset.swipe,
    };
  },
  { passive: true },
);
document.addEventListener(
  'touchend',
  (e) => {
    if (!touch) return;
    const { x, y, area } = touch;
    touch = null;
    const dx = e.changedTouches[0].clientX - x,
      dy = e.changedTouches[0].clientY - y;
    if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.4)
      (area === 'dish' ? stepPhoto : stepHero)(dx < 0 ? 1 : -1);
  },
  { passive: true },
);
document.addEventListener(
  'touchcancel',
  () => {
    touch = null;
  },
  { passive: true },
);
document.addEventListener(
  'error',
  (e) => {
    const img = e.target;
    if (
      !(img instanceof HTMLImageElement) ||
      !img.dataset.photoId ||
      img.dataset.retried
    )
      return;
    img.dataset.retried = 'true';
    const fallback = localPhoto(
      img.dataset.photoId,
      Number(img.dataset.photoIndex),
    );
    if (
      new URL(img.src).pathname !== fallback ||
      new URL(img.src).origin !== location.origin
    )
      img.src = fallback;
  },
  true,
);
window.addEventListener('storage', (event) => {
  if (store.user && event.key === cartKey()) {
    loadCart();
    refreshBag();
  }
});
boot();
