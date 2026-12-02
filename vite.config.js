import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

// Addons import from 'three'; point that at the WebGPU build so the bundle
// carries one renderer (WebGPURenderer with its WebGL2 backend), not two.
export default defineConfig({
  resolve: {
    alias: [{ find: /^three$/, replacement: fileURLToPath(new URL('./node_modules/three/build/three.webgpu.js', import.meta.url)) }],
  },
  build: {
    chunkSizeWarningLimit: 1200,
    // three.js in its own chunk: it changes rarely, so it stays cached across app updates,
    // and it downloads in parallel with the app chunk (src/entry.js imports main.js lazily).
    rollupOptions: { output: { manualChunks: id => (id.includes('/node_modules/three/') ? 'three' : undefined) } },
  },
});
