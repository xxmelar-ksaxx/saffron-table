import {createHash, randomUUID} from 'node:crypto';
import {dishMap} from './menu.mjs';
import {HttpError} from './orders.mjs';

// The transcript belongs to the chat. An offer or a one-order request belongs
// to the uninterrupted ordering context in which the diner made it.
export function conversationWindow(chat, context, orderAnchor) {
  const messages = chat?.messages || [];
  const sameMeal =
    chat?.contextKey === context.day + '/' + context.slot &&
    (chat.orderAnchor ?? null) === orderAnchor;
  const boundary = sameMeal
    ? messages.findLastIndex(
        (m) =>
          m.context?.day !== context.day ||
          m.context?.slot !== context.slot ||
          (m.orderAnchor ?? null) !== orderAnchor,
      )
    : messages.length - 1;
  let earlierBriefs = chat?.earlierBriefs || [];
  if (!sameMeal && chat?.brief && messages.at(-1)?.context) {
    earlierBriefs = [
      ...earlierBriefs,
      {context: messages.at(-1).context, text: chat.brief},
    ].slice(-8);
  }
  return {
    messages: messages.slice(boundary + 1),
    conversation: {
      ...(sameMeal && chat?.groupProposal ? {groupProposal: chat.groupProposal} : {}),
      brief: sameMeal ? (chat?.brief ?? null) : null,
      earlierBriefs,
      earlierTurns: messages
        .slice(0, boundary + 1)
        .map(({role, text, context, dishIds, offerDishId}) => ({
          role,
          text,
          context,
          dishIds,
          offerDishId,
        })),
    },
  };
}

export function chatRequest(body, context) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text || text.length > 1600)
    throw new HttpError(400, 'Write a message of 1–1,600 characters.');
  const requestId = body.requestId ?? randomUUID();
  if (
    typeof requestId !== 'string' ||
    !/^[a-zA-Z0-9_-]{12,100}$/.test(requestId)
  )
    throw new HttpError(400, 'Use a valid message ID.');

  const items = body.bagItems ?? [];
  if (!Array.isArray(items) || items.length > dishMap.size)
    throw new HttpError(400, 'Refresh your bag and try again.');
  const seen = new Set();
  const bagItems = items
    .map((item) => {
      if (
        !dishMap.has(item?.dishId) ||
        seen.has(item.dishId) ||
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 20
      )
        throw new HttpError(400, 'Refresh your bag and try again.');
      seen.add(item.dishId);
      return {dishId: item.dishId, quantity: item.quantity};
    })
    .sort((a, b) => a.dishId.localeCompare(b.dishId));
  const displayed = Array.isArray(body.displayedDishIds)
    ? [
        ...new Set(
          body.displayedDishIds.slice(0, dishMap.size).filter((id) => dishMap.has(id)),
        ),
      ]
    : null;
  const openingDishId = dishMap.has(body.openingDishId)
    ? body.openingDishId
    : null;
  const handlesBag = body.requestId != null && Array.isArray(body.bagItems);
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify({
        text,
        context,
        bagItems,
        displayed,
        handlesBag,
        ...(body.bagEditVersion === 1 ? {bagEditVersion: 1} : {}),
        ...(openingDishId && {openingDishId}),
      }),
    )
    .digest('hex');
  return {
    text,
    requestId,
    bagItems,
    displayed,
    openingDishId,
    handlesBag,
    handlesEdit: handlesBag && body.bagEditVersion === 1,
    fingerprint,
  };
}

export function replyView(message) {
  return {
    requestId: message.requestId,
    reply: message.text,
    provider: message.provider,
    dishIds: message.dishIds,
    reasons: message.reasons,
    memorySummary: message.memorySummary,
    offerDishId: message.offerDishId,
    bagAction: message.bagAction,
    awaitingSelection: message.awaitingSelection,
  };
}

export function replayTurn(user, request, orderAnchor) {
  const message = user.chat?.messages?.find(
    (m) => m.role === 'assistant' && m.requestId === request.requestId,
  );
  if (!message) {
    // A reset or an older turn falling out of the transcript must not turn a
    // delivery retry into another selection in a new conversation.
    if (user.recentChatRequests?.includes(request.requestId))
      throw new HttpError(
        409,
        'This message belongs to an earlier conversation. Open your current chat.',
      );
    return null;
  }
  if (message.fingerprint !== request.fingerprint)
    throw new HttpError(
      409,
      'This message ID has already been used for another request.',
    );
  if (message.bagAction && message.orderAnchor !== orderAnchor)
    throw new HttpError(
      409,
      'An order has been confirmed since this message. Check your bag before continuing.',
    );
  return replyView(message);
}
