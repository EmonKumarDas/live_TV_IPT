import { defineConfig } from 'vite'
import { resolve } from 'node:path'

export default defineConfig({
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: {
        web: resolve(__dirname, 'index.html'),
        mobile: resolve(__dirname, 'mobile.html'),
        tv: resolve(__dirname, 'tv.html'),
      },
    },
  },
})
