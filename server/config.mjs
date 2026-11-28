import dotenv from 'dotenv';
import {fileURLToPath} from 'node:url';

// Allow a checkout-local file or the parent Foodics workspace configuration.
dotenv.config({
  path: [
    fileURLToPath(new URL('../.env', import.meta.url)),
    fileURLToPath(new URL('../../.env', import.meta.url)),
  ],
  quiet: true,
});
const env = process.env;
function cdnBase(domain, prefix) {
  if (!domain) return '';
  const url = new URL(domain.includes('://') ? domain : 'https://' + domain);
  const base = url.pathname.replace(/\/+$/, '');
  const root = (prefix || '').split('/').filter(Boolean).join('/');
  url.pathname = root && !base.endsWith('/' + root) ? base + '/' + root : base;
  return url.href.replace(/\/+$/, '');
}
export const config = {
  port: Number(env.PORT || 3000),
  bindAddress: env.HTTP_BIND_ADDRESS || undefined,
  database: env.MONGODB_DB_NAME,
  uri: env.MONGODB_URI,
  secret: env.ACCESS_TOKEN_SECRET,
  apiKey: env.DEEPSEEK_API,
  cdn: cdnBase(env.AWS_CLOUDFRONT_DOMAIN, env.AWS_S3_ROOT_PATH),
};
