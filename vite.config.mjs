import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
import {config} from './server/config.mjs';
const at = (path) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig({
  root: at('./client/'),
  publicDir: at('./public/'),
  build: {outDir: at('./dist/'), emptyOutDir: true},
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {'/api': 'http://127.0.0.1:' + config.port},
  },
});
