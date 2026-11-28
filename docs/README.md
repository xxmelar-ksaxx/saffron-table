# Run Saffron Table

Use Node.js 22.12 or later, npm, a MongoDB database, and a DeepSeek API key. The repository includes the menu and all 48 dish photos. You can also try the [hosted demo](https://saffron.yousif0.com/).

## Local setup

1. From the repository root, install dependencies with `npm ci`.
2. On a fresh checkout, run `cp .env.example .env`. Set the four required variables below. MongoDB needs permission to read and write documents and create indexes. Keep credentials in your local environment.
3. Build and start the application.

```sh
npm run build
npm start
```

Open [localhost on port 3000](http://localhost:3000). For development with live updates, stop the server and run `npm run dev`. The development UI is at [localhost on port 5173](http://localhost:5173).

| Required variable | Purpose |
| --- | --- |
| `MONGODB_URI` | Connection string for your MongoDB instance |
| `MONGODB_DB_NAME` | Database for diner profiles, sessions, conversations and orders |
| `ACCESS_TOKEN_SECRET` | A private random secret for hashing session tokens |
| `DEEPSEEK_API` | API key for the conversational assistant |

The server checks process environment variables first, then the repository’s `.env`, then its parent directory’s `.env`. Optional overrides include `DEEPSEEK_MODEL`, `PORT` and `HTTP_BIND_ADDRESS`.

## Demo access

Enter a fictional email and choose **Take a seat**. First-time guests enter their name. Returning guests use the same email to reopen their table. Email serves as a demo ID without ownership verification, so use fictional profiles for testing. **Confirm demo order** saves a simulated order.

To explore the dashboard, enter **admin@email.com** and select **Admin**. It shows confirmed order count, simulated sales, average order value, best-selling dishes by quantity, and order counts by meal period.

## Hosting and photos

The hosted app runs as one Node.js/Express service on the MFS server. Nginx handles HTTPS and forwards requests to the app. MongoDB stores the records, DeepSeek handles model requests, and CloudFront delivers dish images. For a container deployment, the included [Dockerfile](../Dockerfile) builds the UI and starts the service. Supply the four required variables at runtime. The `/api/health` endpoint checks database connectivity.

To serve photos through your own CloudFront distribution, set `AWS_CLOUDFRONT_DOMAIN` and `AWS_S3_ROOT_PATH`. The optional photo publisher uses Python’s Boto3 S3 client. Publishing also requires `AWS_S3_ENDPOINT_URL`, `AWS_S3_BUCKET_NAME`, `AWS_S3_BUCKET_REGION`, `AWS_S3_ACCESS_KEY` and `AWS_S3_SECRET_KEY`. See the [photo preparation and publishing script](../scripts/dish_photos.py).

## Run the checks

| Command | What it checks |
| --- | --- |
| `npm test` | Menu data, memory rules, order validation and bag edits |
| `npm run evaluate:memory` | Twelve scripted repeat-order cases comparing weekday and meal-period memory with pooled history |
| `npm run test:integration` | API and database behavior using temporary MongoDB collections |
| `CHECK_DEEPSEEK=1 npm run test:integration` | Adds conversational scenarios using the live model |
| `npm run test:browser` | Builds the UI and tests it on desktop and mobile layouts using local Google Chrome and the configured MongoDB database |

[Back to the project overview](../README.md)
