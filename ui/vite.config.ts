import { defineConfig } from 'vite'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tsconfigPaths from "vite-tsconfig-paths";

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  build: {
    sourcemap: false,
  },
  plugins: [
    {
      name: 'keep-dist-placeholder',
      closeBundle() {
        const distDir = fileURLToPath(new URL('./dist', import.meta.url))
        mkdirSync(distDir, { recursive: true })
        writeFileSync(`${distDir}/.gitkeep`, '')
      },
    },
    {
      name: 'prep-pdf',
      enforce: 'pre',
      transform(code, id) {
        // Keep the viewer's color scheme and variables local to the document pane.
        if (id.endsWith('pdfjs-dist/web/pdf_viewer.css')) return code.replaceAll(':root', '.prep-pdf')
      },
      generateBundle() {
        // PDF.js requests these by filename when a document needs them.
        for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
          const base = `node_modules/pdfjs-dist/${dir}`
          for (const file of readdirSync(base)) {
            this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${file}`, source: readFileSync(`${base}/${file}`) })
          }
        }
      },
    },
    react(),
    tsconfigPaths()
  ],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
})
