import { build, context } from 'esbuild'
import { copyFile, mkdir } from 'node:fs/promises'

const options = {
  entryPoints: { app: 'apps/web/main.ts', styles: 'apps/web/styles/app.css' },
  outdir: 'dist',
  assetNames: 'fonts/[name]-[hash]',
  loader: { '.woff2': 'file', '.woff': 'file' },
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  bundle: true,
  logLevel: 'info',
}

await mkdir('dist', { recursive: true })
await Promise.all(['index.html', 'logo.svg'].map((file) => copyFile('apps/web/' + file, 'dist/' + file)))
if (process.argv.includes('--watch')) {
  const ctx = await context(options)
  await ctx.watch()
} else {
  await build(options)
}
