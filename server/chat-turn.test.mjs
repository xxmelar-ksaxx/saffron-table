import {test} from 'node:test';
import assert from 'node:assert/strict';
import {conversationWindow} from './chat-turn.mjs';

const lunch = {day: 'Tuesday', slot: 'lunch'};
const dinner = {day: 'Tuesday', slot: 'dinner'};
const current = {
  contextKey: 'Tuesday/lunch',
  orderAnchor: null,
  brief: 'Wants a light lunch; the falafel was too heavy.',
  messages: Array.from({length: 60}, (_, i) => ({
    role: i % 2 ? 'assistant' : 'user',
    text: 'Turn ' + i,
    context: lunch,
    orderAnchor: null,
    requestId: 'request-' + i,
  })),
};

test('the first and last retained turns reach the model together with the running meal brief', () => {
  const window = conversationWindow(current, lunch, null);
  assert.equal(window.messages.length, 60);
  assert.equal(window.messages[0].text, 'Turn 0');
  assert.equal(window.messages.at(-1).text, 'Turn 59');
  assert.equal(window.conversation.brief, current.brief);
  assert.deepEqual(window.conversation.earlierTurns, []);
});

test('a changed meal or confirmed order leaves previous dialogue available only as background', () => {
  for (const [context, order] of [
    [dinner, null],
    [lunch, 'new-order'],
  ]) {
    const {messages, conversation} = conversationWindow(
      current,
      context,
      order,
    );
    assert.deepEqual(messages, []);
    assert.equal(conversation.brief, null);
    assert.equal(conversation.earlierTurns.length, 60);
    assert.equal(conversation.earlierTurns[0].requestId, undefined);
    assert.deepEqual(conversation.earlierBriefs, [
      {context: lunch, text: current.brief},
    ]);
  }
});

test('returning to a previous time keeps the old offer outside the current order', () => {
  const chat = {
    ...current,
    messages: [
      {
        role: 'assistant',
        text: 'Try the falafel.',
        context: lunch,
        offerDishId: 'falafel-bowl',
      },
      {role: 'user', text: 'And for dinner?', context: dinner},
      {
        role: 'user',
        text: 'Back to lunch, how about something else?',
        context: lunch,
      },
    ],
  };
  const {messages, conversation} = conversationWindow(chat, lunch, null);
  assert.deepEqual(messages, chat.messages.slice(-1));
  assert.equal(conversation.earlierTurns[0].offerDishId, 'falafel-bowl');
  assert.deepEqual(
    conversationWindow({messages: []}, lunch, null).conversation,
    {
      brief: null,
      earlierBriefs: [],
      earlierTurns: [],
    },
  );
});
