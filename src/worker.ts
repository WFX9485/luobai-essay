import handler from '@tanstack/react-start/server-entry'

/**
 * 百度搜索资源平台的文件验证：要求 https://<域名>/baidu_verify_codeva-H5CWQ0j0FX.html
 * 直接返回这段固定内容。注意两点：
 * 1. 文件必须能按原样路径访问——Cloudflare 的静态资源层不会提供 .html 文件（会交给 Worker），
 *    所以这里在 Worker 里直接应答，而不再依赖 public/ 下的同名文件。
 * 2. 验证通过后不要删这个分支，否则百度复核时会失去验证状态。
 */
const BAIDU_VERIFY_PATH = '/baidu_verify_codeva-H5CWQ0j0FX.html'
const BAIDU_VERIFY_BODY = '6b61aa365c7c8cd078f8e7ca44ea8c8d'

export default {
  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    if (pathname === BAIDU_VERIFY_PATH) {
      return new Response(BAIDU_VERIFY_BODY, {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'x-robots-tag': 'all',
          'cache-control': 'public, max-age=600',
        },
      })
    }
    return handler.fetch(request)
  },
}
