import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'

/**
 * 本地预览时给所有响应加上 no-store。
 * 不加的话浏览器会缓存上一版页面代码，改动后出现"页面卡在正在加载 / 按钮点不动 / This page couldn't load"。
 */
function devNoStore() {
  return {
    name: 'dev-no-store',
    enforce: 'pre' as const,
    apply: 'serve' as const,
    configureServer(server: { middlewares: { use: (fn: unknown) => void } }) {
      server.middlewares.use(
        (_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate')
          res.setHeader('Pragma', 'no-cache')
          res.setHeader('Expires', '0')
          next()
        },
      )
    },
  }
}

const config = defineConfig({
  resolve: { tsconfigPaths: true },
  // cloudflare() 必须放第一个：它提供 Worker 运行时（workerd）和 D1 数据库绑定
  plugins: [
    cloudflare({ viteEnvironment: { name: 'ssr' } }),
    devNoStore(),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
  ],
  server: {
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
    },
  },
})

export default config