import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';
export default defineConfig({ plugins: [sveltekit()], test: { setupFiles: ['./tests/setup.ts'], env: { NOVEL_STUDIO_DB: ':memory:' }, include: ['tests/**/*.test.ts'], fileParallelism: false } });
