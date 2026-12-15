import { defineConfig } from 'vite';

// Pages: the map (index.html), the team's recording studio (studio.html),
// and the printable postcards (print.html).
export default defineConfig({
  build: {
    target: 'es2022',   // studio.js uses top-level await
    rollupOptions: {
      input: { main: 'index.html', studio: 'studio.html', print: 'print.html' },
    },
  },
});
