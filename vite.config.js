import { defineConfig } from 'vite';

// The admin panel's API (netlify/functions/) runs on Netlify. On a laptop,
// `npm run dev` / `npm run preview` serve the same functions here, storing
// data in .admin-data/ instead of Netlify Blobs. Local password: the
// ADMIN_PASSWORD environment variable, or "admin".
function localApi() {
  const routes = [
    [/^\/api\/events$/, 'events.mjs'],
    [/^\/api\/admin\/check$/, 'admin-check.mjs'],
    [/^\/api\/media(?:\/([\w.-]+))?$/, 'media.mjs'],
  ];
  const middleware = (loadFunction) => async (req, res, next) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const route = routes.find(([re]) => re.test(url.pathname));
    if (!route) return next();
    process.env.LUMOS_LOCAL_STORE ??= '.admin-data';
    process.env.ADMIN_PASSWORD ??= 'admin';
    try {
      const { default: handler } = await loadFunction(route[1]);
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
      });
      const key = url.pathname.match(route[0])[1];
      const response = await handler(request, { params: key ? { key } : {} });
      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (e) {
      res.statusCode = 500;
      res.end(String(e?.stack ?? e));
    }
  };
  return {
    name: 'lumos-local-api',
    configureServer(server) {
      // Keep local functions and their imports in Vite's invalidation graph.
      server.middlewares.use(middleware((file) => server.ssrLoadModule(`/netlify/functions/${file}`)));
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware((file) => import(new URL(`./netlify/functions/${file}`, import.meta.url).href)));
    },
  };
}

// Pages: the map (index.html), the team's recording studio (studio.html),
// the printable postcards (print.html) and the admin panel (admin.html).
export default defineConfig({
  plugins: [localApi()],
  build: {
    target: 'es2022',   // studio.js uses top-level await
    rollupOptions: {
      input: { main: 'index.html', studio: 'studio.html', print: 'print.html', admin: 'admin.html' },
    },
  },
});
