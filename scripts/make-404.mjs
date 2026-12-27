// GitHub Pages has no rewrites: it answers an unknown path with 404.html, so that file is the app.
// Runs after the build, which keeps the copy out of the service worker precache.
import { copyFileSync } from 'node:fs';

const dist = new URL('../dist/', import.meta.url);
copyFileSync(new URL('index.html', dist), new URL('404.html', dist));
