import { defineConfig } from 'vite';
import { youtubeCompanionPlugin } from './server/youtubeMiddleware';

export default defineConfig({
  base: './',
  plugins: [youtubeCompanionPlugin()],
  server: {
    port: 5173,
    open: false,
  },
});
