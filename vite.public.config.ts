import { fileURLToPath } from 'node:url';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/postcss';

const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig({
  root: root + 'deployment/public-map',
  publicDir: root + 'public',
  resolve: { alias: {
    '@': root,
    ...Object.fromEntries(['layers.png','layers-2x.png','marker-icon.png'].map(name=>[
      'images/'+name, root+'node_modules/leaflet/dist/images/'+name,
    ])),
  } },
  css: { postcss: { plugins: [tailwindcss()] } },
  plugins: [react(), {
    // Private working imagery stays out of public/, production assets and Git.
    name: 'tizimin-local-review',
    apply: 'serve',
    config(config) {
      if (!['localhost','127.0.0.1'].includes(String(config.server?.host ?? 'localhost'))) return;
      const dir = root + 'work/tizimin/preview/';
      const index = dir + 'index.json';
      if (!existsSync(index)) return;
      const tiles: string[] = JSON.parse(readFileSync(index,'utf8'));
      if (!tiles.length || !tiles.every(name => /^1[0-7]-\d+-\d+$/.test(name) && existsSync(dir+name+'.webp'))) return;
      const version = Math.trunc(statSync(index).mtimeMs);
      const prefix = '/local-tizimin/' + version + '/';
      return { define: { __TIZIMIN_PREVIEW__: JSON.stringify({prefix, tiles}) } };
    },
    configureServer(server) {
      const value = server.config.define?.__TIZIMIN_PREVIEW__;
      if (!value) return;
      const {prefix,tiles} = JSON.parse(String(value));
      const names = new Set(tiles);
      server.middlewares.use(prefix,(req,res,next)=>{
        const name = req.url?.split('?')[0].slice(1);
        if (!name || !names.has(name) || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '')) return next();
        res.setHeader('Cache-Control','private, max-age=86400, immutable');
        res.setHeader('Content-Type','image/webp');
        createReadStream(root+'work/tizimin/preview/'+name+'.webp').on('error',next).pipe(res);
      });
    },
  }],
  build: {
    outDir: root + 'dist/public-map', emptyOutDir: true, copyPublicDir: false,
    target: ['chrome111', 'edge111', 'firefox128', 'safari16.4'],
    cssTarget: ['chrome111', 'firefox128', 'safari16.4'],
    rolldownOptions:{output:{codeSplitting:{groups:[{name:'react-runtime',test:/\/node_modules\/(?:react|react-dom|scheduler)\//}]}}},
  },
});
