import { fileURLToPath, URL } from 'node:url';
import { execSync } from 'node:child_process';
import { defineConfig, loadEnv, type Plugin, type Rolldown } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * The first thing the page asks for is the session (API) and the base map's style (tile server). Their hosts each have
 * a certificate of their own, so the page's connection is not shared with them: the browser opens both while it loads
 * the page's scripts instead of after. The API is asked with the login cookie, the tile server without, and a
 * connection is only used for requests of the same kind. The defaults are those of src/config.ts.
 */
function preconnect(env: Record<string, string | undefined>): Plugin {
  const origin = (url: string) => { try { return new URL(url).origin; } catch { return null; } };
  const hosts = [
    { href: origin(env.VITE_API_URL ?? 'https://api.fundermaps.com'), crossorigin: 'use-credentials' },
    { href: origin(env.VITE_TILESERVER_URL ?? 'https://tiles.fundermaps.com'), crossorigin: true },
  ];
  return {
    name: 'preconnect',
    transformIndexHtml: () => hosts.flatMap(({ href, crossorigin }) => (href ? [{ tag: 'link', attrs: { rel: 'preconnect', href, crossorigin }, injectTo: 'head' as const }] : [])),
  };
}

/**
 * The map page is a file of its own (App.vue), and so is MapLibre. Named in index.html, both come down at once with the
 * page's first script instead of after it has run; that script meanwhile asks the API who is looking. The map page's
 * own files only: what it fetches later (import()) is left out. A static import of the map page, or of anything that
 * imports maplibre-gl, from the page's first script (main.ts, App.vue) undoes that.
 */
function preloadMapPage(): Plugin {
  return {
    name: 'preload-map-page',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const bundle = ctx.bundle;
        const page = bundle && Object.values(bundle).find((c) => c.type === 'chunk' && c.facadeModuleId?.endsWith('/src/pages/MapView.vue'));
        if (!bundle || !page) return;
        // a chunk and the chunks it imports, for the map page; the entry's own are in the page already
        const closure = (file: string, into = new Set<string>()) => {
          const c = bundle[file];
          if (c?.type === 'chunk' && !into.has(file)) { into.add(file); c.imports.forEach((f) => closure(f, into)); }
          return into;
        };
        const entry = Object.values(bundle).find((c) => c.type === 'chunk' && c.isEntry);
        const loaded = entry ? closure(entry.fileName) : new Set<string>();
        const scripts = [...closure(page.fileName)].filter((f) => !loaded.has(f));
        const styles = new Set(scripts.flatMap((f) => [...((bundle[f] as Rolldown.OutputChunk).viteMetadata?.importedCss ?? [])]));
        return [
          ...scripts.map((f) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `/${f}` }, injectTo: 'head' as const })),
          ...[...styles].map((f) => ({ tag: 'link', attrs: { rel: 'stylesheet', crossorigin: true, href: `/${f}` }, injectTo: 'head' as const })),
        ];
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  try {
    process.env.VITE_GIT_COMMIT_HASH = execSync('git rev-parse --short HEAD').toString().trimEnd();
  } catch {
    process.env.VITE_GIT_COMMIT_HASH = 'unknown';
  }

  // A build id in every file name: during a deploy the static host's catch-all can answer a chunk URL that does not
  // exist (yet) with index.html, and the CDN then caches that HTML under the .js URL for a day. Fresh names per build
  // mean a poisoned URL is never asked for again (same fix as the current map app).
  const buildId = Date.now().toString(36);
  const names = {
    entryFileNames: `assets/[name]-[hash]-${buildId}.js`,
    chunkFileNames: `assets/[name]-[hash]-${buildId}.js`,
    assetFileNames: `assets/[name]-[hash]-${buildId}[extname]`,
  };

  return {
    // every component is written with <script setup>: the Options API's support code is left out of the bundle
    plugins: [vue({ features: { optionsAPI: false } }), preconnect(loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_')), preloadMapPage()],
    // a plain text in the code, so that a build without it drops "Onder dit pand" altogether
    define: { 'import.meta.env.VITE_GROUND': JSON.stringify(process.env.VITE_GROUND ?? '') },
    resolve: {
      alias: [{ find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) }],
    },
    worker: {
      format: 'es' as const,
      rollupOptions: { output: names },
    },
    build: {
      // maplibre-gl (~1.2 MB) is the floor of the bundle and three (~0.5 MB) the floor of the 3D engine, each in its
      // own chunk. Only the 3D view fetches three: it hangs under src/engine/engine3d.ts, which the map loads with
      // import(). A static import of three, or of a module that imports it, from the page's own script undoes that.
      chunkSizeWarningLimit: 1800,
      rollupOptions: {
        output: {
          ...names,
          manualChunks(id: string) {
            // its stylesheet is the page's (main.ts): in this chunk it would make the page's first script import MapLibre
            if (id.includes('maplibre-gl') && !id.endsWith('.css')) return 'maplibre-gl';
            if (id.includes('node_modules/three')) return 'three';
          },
        },
      },
    },
  };
});
