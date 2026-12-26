import { drizzle } from 'drizzle-orm/d1'
import { env } from 'cloudflare:workers'

import * as schema from './schema'

/**
 * D1 绑定名是 DB（见 wrangler.jsonc 的 d1_databases）。
 * 这个文件只在服务端（Worker）里被引用，不会打进浏览器代码。
 */
export const db = drizzle(env.DB, { schema })
