import {MongoClient} from 'mongodb';
import {config} from './config.mjs';
import {createApp} from './app.mjs';

if (!config.uri || !config.database || !config.secret || !config.apiKey) {
  console.error(
    'Set MONGODB_URI, MONGODB_DB_NAME, ACCESS_TOKEN_SECRET and DEEPSEEK_API in the environment.',
  );
  process.exit(1);
}
const client = new MongoClient(config.uri, {serverSelectionTimeoutMS: 10000});
try {
  await client.connect();
  const app = await createApp({db: client.db(config.database), config});
  const server = app.listen(config.port, config.bindAddress, () =>
    console.log(
      'Saffron Table is listening on http://localhost:' + config.port,
    ),
  );
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () =>
      server.close(() => client.close().then(() => process.exit(0))),
    );
} catch (error) {
  console.error(
    'Unable to start Saffron Table:',
    error.name,
    error.codeName || '',
  );
  await client.close();
  process.exitCode = 1;
}
