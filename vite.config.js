import { defineConfig } from 'vite';

// Two pages: the map (index.html) and the team's recording studio (studio.html).
export default defineConfig({
  build: {
    target: 'es2022',   // studio.js uses top-level await
    rollupOptions: {
      input: { main: 'index.html', studio: 'studio.html' },
    },
  },
});
