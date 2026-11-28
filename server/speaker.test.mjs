import {test} from 'node:test';
import assert from 'node:assert/strict';
import {answerMenuQuestion} from './speaker.mjs';
import {catalog, dishMap} from './menu.mjs';

const chosen = 'chicken-caesar';
const prior = {
  role: 'assistant',
  text: 'How about Garden Fattoush?',
  dishIds: ['fattoush'],
  offerDishId: 'fattoush',
};
const turn = {
  apiKey: 'fixture',
  context: {day: 'Friday', slot: 'dinner'},
  text: 'i want a protain',
  messages: [{role: 'user', text: 'I want something light today'}, prior],
  conversation: {brief: 'A light meal', earlierTurns: []},
  plan: {intent: 'recommend', focus: []},
  menu: catalog,
  eligible: catalog,
  rules: [],
  info: {insights: [], reasons: {}},
};
function model(t, response) {
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const json = JSON.parse(options.body);
    const answer = response(JSON.parse(json.messages[1].content));
    return Response.json({
      choices: [{message: {content: JSON.stringify(answer)}}],
    });
  });
}

test('searches the full eligible menu with the conversation and renders ingredient evidence', async (t) => {
  model(t, (input) => {
    assert.deepEqual(
      input.history.map((turn) => turn.text),
      turn.messages.map((turn) => turn.text),
    );
    assert.equal(input.brief, turn.conversation.brief);
    assert.deepEqual(
      input.eligibleDishIds,
      catalog.map((dish) => dish.id),
    );
    assert.ok(
      input.menu
        .find((dish) => dish.id === chosen)
        .ingredients.includes('chicken'),
    );
    return {
      reply:
        'For a light meal with a main protein, try {dish:chicken-caesar} at {price:chicken-caesar}. The grilled {ingredient:chicken-caesar:chicken} sits on romaine.',
      dishIds: [chosen],
      offerDishId: chosen,
      reasons: {[chosen]: 'Grilled chicken over greens.'},
    };
  });
  const answer = await answerMenuQuestion(turn);
  assert.equal(
    answer.reply,
    'For a light meal with a main protein, try Chicken Caesar at $16. The grilled chicken sits on romaine.',
  );
  assert.deepEqual(answer.picks, [dishMap.get(chosen)]);
  assert.equal(answer.offerDishId, chosen);
});

test('explains an earlier dish that cannot be offered under the current restrictions', async (t) => {
  model(t, (input) => {
    assert.equal(input.question.references[0], 'beet-feta-salad');
    assert.ok(!input.eligibleDishIds.includes('beet-feta-salad'));
    assert.equal(input.earlierTurns[0].offerDishId, 'beet-feta-salad');
    return {
      reply:
        'In the {dish:beet-feta-salad}, {ingredient:beet-feta-salad:feta} supplies some protein, but the salad has no main protein like grilled chicken.',
      dishIds: [],
      offerDishId: null,
    };
  });
  const answer = await answerMenuQuestion({
    ...turn,
    plan: {intent: 'details', focus: ['beet-feta-salad']},
    text: 'Where was the protein in the previous salad?',
    eligible: [],
    conversation: {earlierTurns: [{...prior, offerDishId: 'beet-feta-salad'}]},
  });
  assert.match(answer.reply, /feta supplies some protein/);
  assert.deepEqual(answer.picks, []);
});

test('asks the model to repair ungrounded ingredient claims and prevents ineligible cards', async (t) => {
  let calls = 0;
  model(t, ({correction}) => {
    calls++;
    if (calls === 2) assert.match(correction.issue, /supported menu fact/);
    return !correction
      ? {
          reply: '{dish:chicken-caesar} has {ingredient:chicken-caesar:tuna}.',
          dishIds: [chosen],
          offerDishId: chosen,
        }
      : {
          reply:
            '{dish:chicken-caesar} has {ingredient:chicken-caesar:chicken}.',
          dishIds: [chosen],
          offerDishId: chosen,
        };
  });
  await assert.rejects(
    answerMenuQuestion({...turn, eligible: [dishMap.get('fattoush')]}),
    {status: 503},
  );
  assert.equal(calls, 2);
});

test('calorie tokens use menu estimates and unsupported nutrient or purchase claims are rejected', async (t) => {
  let reply = 'There are 42 grams of protein in {dish:chicken-caesar}.';
  model(t, () => ({reply, dishIds: [chosen], offerDishId: null}));
  await assert.rejects(answerMenuQuestion(turn), {status: 503});
  reply = '{dish:chicken-caesar} has {calories:chicken-caesar}.';
  assert.match((await answerMenuQuestion(turn)).reply, /about 530 kcal per serving/);
  reply = 'I’ve added the {dish:chicken-caesar} to your bag.';
  await assert.rejects(answerMenuQuestion(turn), {status: 503});
});

test('validates literal catalog prices, capability-independent tooltips and the budget cap', async (t) => {
  let price = 16;
  model(t, () => ({
    reply:
      'For something under $18, I’d go with Chicken Caesar for $' + price + '.',
    dishIds: [chosen],
    offerDishId: chosen,
    reasons: {[chosen]: 'An unverified 40 grams per serving.'},
  }));
  const constrained = {...turn, rules: [{field: 'budget', value: 18}]};
  const res = await answerMenuQuestion(constrained);
  assert.equal(
    res.reply,
    'For something under $18, I’d go with Chicken Caesar for $16.',
  );
  assert.equal(res.reasons[chosen], dishMap.get(chosen).description);
  price = 18;
  await assert.rejects(answerMenuQuestion(constrained), {status: 503});
});

test('does not attribute chicken from another catalog record to the garden salad', async (t) => {
  model(t, () => ({
    reply: 'The {dish:fattoush} contains {ingredient:shish-tawook:chicken}.',
    dishIds: ['fattoush'],
    offerDishId: null,
  }));
  await assert.rejects(answerMenuQuestion(turn), {status: 503});
});

test('a historical chat recap can quote the diner’s original request including an expired budget', async (t) => {
  model(t, ({history}) => ({
    reply: 'Your first request was ' + history[0].quoteToken + '.',
    dishIds: [],
    offerDishId: null,
  }));
  const res = await answerMenuQuestion({
    ...turn,
    plan: {intent: 'recall'},
    text: 'What did I first ask for?',
    messages: [{role: 'user', text: 'Something under $14, please'}],
  });
  assert.equal(
    res.reply,
    'Your first request was “Something under $14, please”.',
  );
  assert.deepEqual(res.picks, []);
  assert.equal(res.offerDishId, null);
});

test('a contextual ingredient answer can name just the verified ingredient and keep the referenced card', async (t) => {
  model(t, () => ({
    reply:
      'The {ingredient:falafel-bowl:chickpeas} form the base of the falafel.',
    dishIds: ['falafel-bowl'],
    offerDishId: null,
  }));
  const res = await answerMenuQuestion({
    ...turn,
    plan: {intent: 'details', focus: ['falafel-bowl']},
  });
  assert.equal(res.reply, 'The chickpeas form the base of the falafel.');
  assert.deepEqual(
    res.picks.map((d) => d.id),
    ['falafel-bowl'],
  );
  assert.equal(res.offerDishId, null);
});

test('ordinary numbers for party size, time and card position can appear in menu answers', async (t) => {
  const reply =
    'For 2 people at 7 pm, option 2 is {dish:chicken-caesar} at {price:chicken-caesar}.';
  model(t, () => ({reply, dishIds: [chosen], offerDishId: chosen}));
  assert.equal(
    (await answerMenuQuestion(turn)).reply,
    'For 2 people at 7 pm, option 2 is Chicken Caesar at $16.',
  );
});
