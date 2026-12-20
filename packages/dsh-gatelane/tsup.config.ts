import { copyFileSync } from 'node:fs';
import { defineConfig } from 'tsup';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  entry: { index: fileURLToPath(new URL('./src/host.ts', import.meta.url)) },
  outDir: fileURLToPath(new URL('./lib', import.meta.url)),
  format: ['esm'],
  target: 'node20',
  platform: 'node',
  clean: false,
  dts: false,
  sourcemap: false,
  splitting: false,
  external: ['@deepseek-ai/dsh-tools'],
  async onSuccess() {
    // The browser half is already a self-contained CJS bundle loaded through
    // window.__ModuleLoader__; copy it verbatim next to the host bundle.
    copyFileSync(
      fileURLToPath(new URL('./src/client.js', import.meta.url)),
      fileURLToPath(new URL('./lib/client.js', import.meta.url))
    );
  },
});
