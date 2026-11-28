# Saffron Table

[Open the live restaurant demo](https://saffron.yousif0.com).

Saffron Table is an English-language restaurant ordering assistant. The menu has 24 Mediterranean dishes in eight categories, with USD prices, estimated calories per menu serving, listed ingredients and allergens, spice levels and two original photos per dish. Guests can chat, choose a day and time, explore the menu, inspect dishes, place a simulated order, and revisit their history.

## Run locally

Use Node.js 22.12 or later. From the `saffron-table` directory:

```sh
npm ci
npm run build
npm start
```

Open **http://localhost:3000** when using the supplied port. For frontend hot reload and API restart on server changes, stop the production process and run `npm run dev`. Open **http://localhost:5173**. The API uses `PORT` (default 3000).

The server reads an existing `.env` in either this directory or its parent. Process environment variables take precedence. For a new checkout, copy `.env.example` to `.env` and fill in the service settings.

| Variable | Use |
| --- | --- |
| `MONGODB_URI`, `MONGODB_DB_NAME` | Application database with permission to read, write and create indexes |
| `ACCESS_TOKEN_SECRET` | Server-side secret used to hash opaque browser session tokens |
| `DEEPSEEK_API` | Server-side DeepSeek API key |
| `DEEPSEEK_MODEL` | Optional model override, default `deepseek-flash` |
| `AWS_CLOUDFRONT_DOMAIN`, `AWS_S3_ROOT_PATH` | Public delivery base and object prefix for the menu photography |
| `AWS_S3_ENDPOINT_URL`, `AWS_S3_ACCESS_KEY`, `AWS_S3_SECRET_KEY`, `AWS_S3_BUCKET_NAME`, `AWS_S3_BUCKET_REGION` | Used by the asset publishing script |
| `PORT` | HTTP listening port |
| `HTTP_BIND_ADDRESS` | Optional listening address. Set to `127.0.0.1` when Nginx runs on the same host. |

## Try the demo

1. Enter an email and select **Take a seat**. First-time guests are asked for their name. This demo uses the normalized email as the guest ID. Returning with that address restores the guest’s preferences and orders. My Table opens to a conversation with a few dishes to explore. Each photo opens a gallery, and each card shows the price and an add-to-bag control.
2. Choose **Saturday** and **6 AM – 11 AM**, then say “Hi there.” The assistant greets you for Saturday breakfast. Ask for a vegetarian breakfast under $15, then ask “What’s in the first one?” to follow up on a specific card. To try long-term memory, say “I usually want vegetarian food for lunch,” start a new chat, and switch to the lunch time range.
3. Ask for a light dinner, then say “I want a protein.” Ask “Where’s the protein in that?” to hear which ingredient supplies it in the suggested dish. When Saffron singles out the dish you want, say “let us do it.” Saffron adds it and asks if you want anything else. Reply “no” to open the bag and review the quantity and total. The **Confirm demo order** button places the order.
   For a group, try “Suggest dinner for me and three friends. One friend avoids eggs. Include a salad to share.” Adjust the proposal, then ask Saffron to add the whole plan. You can also add several named dishes, set quantities, remove one serving or a whole dish, and clear the bag through chat. Only checkout confirms an order.
4. Explore **Friday**, **6 PM – 10 PM**. Say “I like to treat myself on Friday evenings.” Then try “Keep it under $15 tonight.” The current limit takes precedence. Confirm an order, and open History to see the selected day, time, prices and total.
5. Confirm a couple of orders in the same time range. Change the day and time, then return to that range to inspect the usual spend. Only confirmed selections count as order evidence. A visit can simulate any weekday or time without changing the device clock.
6. Sign out and enter a different email to see an independent history. For aggregate counts, enter **admin@email.com** (choose a display name on its first visit) and open **Admin**.

## Architecture and engineering decisions

- **Client** — A responsive Vite app with a light interface, self-hosted typefaces, keyboard and touch photo navigation, an order bag and simulated checkout. The day and time default to the visitor’s local clock. Names and chat text are escaped before display. The cart is scoped to the guest on the device.
- **Catalog and photography** — The server owns a versioned menu. The client receives prices and CloudFront asset URLs. Each gallery has a whole-dish view and a detail view generated with Codex ImageGen. Local copies provide a fallback. Prompts and asset preparation instructions are in `scripts/dish-photo-prompts.md` and `scripts/dish_photos.py`.
- **Conversation and recommendations** — DeepSeek reads the conversation, a running summary of the current meal request, the bag, the cards on screen and taste memory. For a menu question it receives all 24 menu records and the eligible dish IDs. It can combine refinements across turns, choose a new dish and explain its choice from listed ingredients. The server checks the selected cards and fills in catalog facts such as prices. For an open-ended meal request, a returning diner sees a compatible dish from their last matching confirmed order first, followed by alternatives for that meal. Older meal windows remain available for backward references. Starting a new chat clears the conversation and its summary. Only explicit checkout creates an order.
- **Memory** — Direct statements may apply to the guest overall, a weekday, a time range, their combination or the current order. Explicit restrictions and current price limits take precedence over inferred habits. Confirmed orders provide evidence for favorite dishes, categories and flavors. Spending profiles use the price per dish in each confirmed order, so quantity alone does not inflate the estimate. The engine uses the median and middle half of observed prices, starting with comparable day-and-time orders and widening to the same time range or overall history when evidence is sparse. A stated treat occasion or repeated higher spending in comparable orders can produce an optional premium pick. For “once a week,” only confirmation of the suggested premium dish uses that allowance. A unique MongoDB index protects it across simultaneous checkouts. The week starts Monday at midnight in the restaurant time zone, Asia/Riyadh. Moving the demo selector stays within that week. Marked treats are excluded from usual spending estimates.
- **Persistence** — MongoDB holds guest profiles, the current conversation, seven-day browser sessions, and confirmed order snapshots. Each diner’s most recent 200 orders inform recommendations. Chat writes use revision checks to protect concurrent edits. Checkout uses server-side catalog prices, a per-user idempotency key, and an atomic insert. Retrying the same confirmation returns one order. Admin statistics are aggregated from the same confirmed orders.
- **Scope** — Email entry intentionally models a demo identity. Anyone who knows an email can assume that identity, including the admin email. Use fictional identities when sharing the demo. Menu allergen data describes listed ingredients and does not establish kitchen cross-contact practices. Time ranges guide ranking and can be explored freely across the full catalog.

Calorie figures are illustrative estimates for one serving of each demo recipe. Bag and receipt totals multiply those estimates by quantities. New receipts preserve the per-serving estimate at checkout. Older receipts use the current estimate when the dish is still in the catalog.

## Validation

```sh
npm test
npm run evaluate:memory
npm run test:integration
CHECK_DEEPSEEK=1 npm run test:integration
npm run test:browser
```

Unit checks exercise the catalog, order validation, recommendations and preference updates. Integration checks use isolated, temporary collections in the configured MongoDB and clean them up. They cover cross-user isolation, independent chats, admin access, context-specific spending and concurrent checkout retries. Setting `CHECK_DEEPSEEK=1` also requires a successful response from the live provider. Browser checks require a local Chrome installation and the configured MongoDB.

The memory evaluation compares the same ranker with two versions of each fictional diner's history. One preserves the order's weekday and time, and one pools the historical evidence. Twelve scripted repeat-order cases across four diners exercise the difference. In the included scenarios, preserving context matched 12 of 12 expected first choices versus 4 of 12 for pooled history. Mean absolute first-choice price error was $0.00 and $4.83 respectively. These are synthetic repeat-order cases. The script prints individual results so reviewers can change the histories and rerun the comparison.

## Deployment

On MFS, Nginx serves the public HTTPS domain and proxies requests to the loopback-only Node.js service on port 3178. The systemd unit is `saffron-table.service`; it starts on boot. Certbot handles certificate renewal.

The application runs as a single Node.js web service. Run `npm ci && npm run build` at build time and `npm start` at runtime, or build the included Dockerfile. Configure the server environment, enable HTTPS at the host, and allow outbound access to the configured MongoDB and DeepSeek endpoints. The S3 upload credentials are needed only when publishing photos. A host can probe `/api/health` for database connectivity. Keep the service running for the duration of a review.
