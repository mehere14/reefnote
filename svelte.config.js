import adapter from '@sveltejs/adapter-node';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
// Test builds go elsewhere, so they never replace the files a running Reefnote is serving.
export default { preprocess: vitePreprocess(), kit: { adapter: adapter({ out: process.env.REEFNOTE_BUILD_DIR || 'build' }) } };
