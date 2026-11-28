import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chooseRecommendation} from './speaker.mjs';
import {dishMap} from './menu.mjs';

const picks = ['shish-tawook', 'lemon-chicken-bowl', 'chicken-caesar'].map(
  (id) => dishMap.get(id),
);
const turn = {
  apiKey: 'fixture',
  context: {day: 'Friday', slot: 'dinner'},
  occasion: 'Friday dinner',
  text: 'Something with a little citrus',
  messages: [],
  picks,
  info: {insights: [], reasons: {}},
};

test('the model can choose a different eligible dish and the app supplies the real price', async () => {
  const recommendation = {
    dishId: 'lemon-chicken-bowl',
    introduction: 'I’d try {dish} at {price}.',
  };
  const choice = await chooseRecommendation({...turn, plan: {recommendation}});
  assert.equal(choice.picks[0].id, 'lemon-chicken-bowl');
  assert.equal(choice.introduction, 'I’d try Lemon Chicken Bowl at $16.');
  recommendation.introduction = 'Your order for {dish} at {price} is placed!';
  assert.equal(
    (await chooseRecommendation({...turn, plan: {recommendation}}))
      .introduction,
    null,
  );
});

test('a cheapest request returns to the model when its initial pick falls outside the tied shortlist', async (t) => {
  const plan = {topic: 'cheapest', recommendation: {dishId: 'shish-tawook'}};
  let answer = 'chicken-caesar';
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    const {messages} = JSON.parse(init.body);
    const {eligible} = JSON.parse(messages[1].content);
    assert.deepEqual(
      eligible.map((dish) => dish.id),
      ['lemon-chicken-bowl', 'chicken-caesar'],
    );
    return Response.json({
      choices: [{message: {content: JSON.stringify({dishId: answer})}}],
    });
  });
  assert.equal(
    (await chooseRecommendation({...turn, plan})).picks[0].id,
    'chicken-caesar',
  );
  answer = 'lamb-chops';
  await assert.rejects(chooseRecommendation({...turn, plan}), {status: 503});
});
