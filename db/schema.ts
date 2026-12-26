import { sql } from 'drizzle-orm'
import { sqliteTable, integer, text, uniqueIndex, index } from 'drizzle-orm/sqlite-core'

/**
 * 数据库已从 Postgres（Netlify Database）迁到 Cloudflare D1（SQLite）。
 * 差异：自增主键用 integer autoincrement，时间存毫秒时间戳（JS Date），
 * tags 从数组类型改成 JSON 文本（读出来仍是 string[]）。
 */

export const users = sqliteTable('users', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  name: text('name').notNull(),
  role: text('role').notNull().default('student'),
  bio: text('bio').notNull().default(''),
  color: text('color').notNull().default('oklch(0.7 0.12 200)'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
})

export const posts = sqliteTable(
  'posts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    authorId: integer('author_id')
      .notNull()
      .references(() => users.id),
    board: text('board').notNull(),
    category: text('category').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    tags: text('tags', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    status: text('status').notNull().default('published'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index('posts_board_created_idx').on(t.board, t.createdAt)],
)

export const comments = sqliteTable('comments', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  postId: integer('post_id')
    .notNull()
    .references(() => posts.id, { onDelete: 'cascade' }),
  authorId: integer('author_id')
    .notNull()
    .references(() => users.id),
  content: text('content').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
})

export const likes = sqliteTable(
  'likes',
  {
    postId: integer('post_id')
      .notNull()
      .references(() => posts.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id),
  },
  (t) => [uniqueIndex('likes_post_user_idx').on(t.postId, t.userId)],
)

/**
 * 附件：文件本体不存在这里，存在 KV（binding ATTACHMENTS），
 * 这张表只存文件信息 + kv_key。post_id 为空表示"已上传但还没发布"，
 * 超过 24 小时还没绑定的行会被当成孤儿清掉。
 */
export const attachments = sqliteTable(
  'attachments',
  {
    id: text('id').primaryKey(),
    postId: integer('post_id').references(() => posts.id, { onDelete: 'set null' }),
    ownerId: integer('owner_id')
      .notNull()
      .references(() => users.id),
    filename: text('filename').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    kind: text('kind').notNull().default('doc'),
    kvKey: text('kv_key').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [
    index('attachments_post_idx').on(t.postId),
    index('attachments_owner_idx').on(t.ownerId),
  ],
)
