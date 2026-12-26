/**
 * vitest 里没有 Worker 运行时，`cloudflare:workers` 这个内置模块解析不到，
 * 用这个空壳顶一下：单元测试只测组件和路由，不会真的查库或读 KV。
 */
export const env = {} as Record<string, unknown>
