import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '../../db'
import { attachments, comments, likes, posts, users } from '../../db/schema'
import type { Post, User } from '@/data/fixtures'
import type { AttachmentMeta } from './attachments'
import { deleteAttachments, readUsage, toAttachmentMeta } from './attachments.server'

/**
 * 班级邀请码只从环境变量 CLASS_INVITE_CODE 读取（线上用 wrangler secret，本地写在 .dev.vars），
 * 不在代码里写死，避免邀请码随仓库公开。
 */
function inviteCode(): string {
  return (process.env.CLASS_INVITE_CODE ?? '').trim()
}

/** Public shape shared with the client. Keep in sync with fixtures.ts types. */
export interface ForumSnapshot {
  users: User[]
  posts: Post[]
  /** 所有已发布内容名下的附件，前端按 postId 过滤 */
  attachments: AttachmentMeta[]
  currentUser: User | null
}

function toUser(row: typeof users.$inferSelect): User {
  return {
    id: String(row.id),
    name: row.name,
    username: row.username,
    role: row.role === 'teacher' ? 'teacher' : 'student',
    bio: row.bio,
    color: row.color,
  }
}

function toPost(
  row: typeof posts.$inferSelect,
  allComments: (typeof comments.$inferSelect)[],
  allLikes: (typeof likes.$inferSelect)[],
): Post {
  return {
    id: String(row.id),
    board: row.board === 'material' ? 'material' : 'essay',
    category: row.category,
    title: row.title,
    content: row.content,
    tags: row.tags ?? [],
    authorId: String(row.authorId),
    createdAt: row.createdAt.toISOString(),
    likedBy: allLikes
      .filter((l) => l.postId === row.id)
      .map((l) => String(l.userId)),
    comments: allComments
      .filter((c) => c.postId === row.id)
      .map((c) => ({
        id: String(c.id),
        authorId: String(c.authorId),
        content: c.content,
        createdAt: c.createdAt.toISOString(),
      })),
  }
}

async function readSnapshot(currentUserId: number | null): Promise<ForumSnapshot> {
  const [userRows, postRows, commentRows, likeRows, attachmentRows] = await Promise.all([
    db.select().from(users).orderBy(users.id),
    db
      .select()
      .from(posts)
      .where(eq(posts.status, 'published'))
      .orderBy(desc(posts.createdAt)),
    db.select().from(comments).orderBy(comments.createdAt),
    db.select().from(likes),
    db
      .select()
      .from(attachments)
      .where(isNotNull(attachments.postId))
      .orderBy(attachments.createdAt),
  ])

  const mappedUsers = userRows.map(toUser)
  const me =
    currentUserId === null
      ? null
      : (mappedUsers.find((u) => u.id === String(currentUserId)) ?? null)

  return {
    // 登录只凭用户名、没有密码，别人的用户名一律不下发，否则谁看到都能直接登进去
    users: mappedUsers.map((u) => (me && u.id === me.id ? u : { ...u, username: '' })),
    posts: postRows.map((p) => toPost(p, commentRows, likeRows)),
    attachments: attachmentRows.map(toAttachmentMeta),
    currentUser: me,
  }
}

export const loadForum = createServerFn({ method: 'GET' })
  .validator((userId: number | null) => userId)
  .handler(async ({ data: userId }) => readSnapshot(userId))

export const signIn = createServerFn({ method: 'POST' })
  .validator(z.object({ username: z.string().trim().min(1) }))
  .handler(async ({ data }) => {
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.username, data.username))
      .limit(1)
    if (!row) return { ok: false as const, error: '没有找到这个用户名，请先去注册' }
    return { ok: true as const, user: toUser(row) }
  })

export const signUp = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      name: z.string().trim().min(1).max(20),
      username: z
        .string()
        .trim()
        .regex(/^[a-zA-Z0-9_]{3,16}$/, '用户名只能是 3–16 位字母、数字或下划线'),
      code: z.string().trim(),
      color: z.string().trim().max(40),
    }),
  )
  .handler(async ({ data }) => {
    const expected = inviteCode()
    if (!expected) {
      return { ok: false as const, error: '站点还没配置班级邀请码，请联系管理员' }
    }
    if (data.code !== expected) {
      return { ok: false as const, error: '班级邀请码不正确' }
    }

    const [exists] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, data.username))
      .limit(1)
    if (exists) return { ok: false as const, error: '这个用户名已经被占用了' }

    const [row] = await db
      .insert(users)
      .values({
        name: data.name,
        username: data.username,
        color: data.color || 'oklch(0.7 0.12 200)',
      })
      .returning()

    return { ok: true as const, user: toUser(row) }
  })

export const createPost = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      authorId: z.number().int().positive(),
      board: z.enum(['essay', 'material']),
      category: z.string().trim().min(1).max(20),
      title: z.string().trim().min(1).max(60),
      content: z.string().trim().min(10).max(20000),
      tags: z.array(z.string().trim().min(1).max(12)).max(5),
      /** 发布前先上传的附件 id，服务端只认自己没有绑定过文章的那些 */
      attachmentIds: z.array(z.string().trim().min(1).max(60)).max(3).optional(),
    }),
  )
  .handler(async ({ data }) => {
    const [row] = await db
      .insert(posts)
      .values({
        authorId: data.authorId,
        board: data.board,
        category: data.category,
        title: data.title,
        content: data.content,
        tags: data.tags,
      })
      .returning()

    const ids = data.attachmentIds ?? []
    if (ids.length > 0) {
      // 只绑定"自己传的、还没挂到文章上"的附件，防止别人拿 id 来抢文件
      await db
        .update(attachments)
        .set({ postId: row.id })
        .where(
          and(
            inArray(attachments.id, ids),
            eq(attachments.ownerId, data.authorId),
            isNull(attachments.postId),
          ),
        )
    }

    return { ok: true as const, id: String(row.id) }
  })

export const toggleLike = createServerFn({ method: 'POST' })
  .validator(z.object({ postId: z.number().int().positive(), userId: z.number().int().positive() }))
  .handler(async ({ data }) => {
    const mine = and(eq(likes.postId, data.postId), eq(likes.userId, data.userId))
    const [existing] = await db.select().from(likes).where(mine).limit(1)

    if (existing) {
      await db.delete(likes).where(mine)
      return { ok: true as const }
    }

    await db
      .insert(likes)
      .values({ postId: data.postId, userId: data.userId })
      .onConflictDoNothing()
    return { ok: true as const }
  })

export const addComment = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      postId: z.number().int().positive(),
      userId: z.number().int().positive(),
      content: z.string().trim().min(1).max(1000),
    }),
  )
  .handler(async ({ data }) => {
    await db.insert(comments).values({
      postId: data.postId,
      authorId: data.userId,
      content: data.content,
    })
    return { ok: true as const }
  })

export const deletePost = createServerFn({ method: 'POST' })
  .validator(z.object({ postId: z.number().int().positive(), userId: z.number().int().positive() }))
  .handler(async ({ data }) => {
    const [post] = await db.select().from(posts).where(eq(posts.id, data.postId)).limit(1)
    if (!post) return { ok: false as const, error: '内容不存在' }

    const [me] = await db.select().from(users).where(eq(users.id, data.userId)).limit(1)
    const allowed = post.authorId === data.userId || me?.role === 'teacher'
    if (!allowed) return { ok: false as const, error: '只能删除自己发布的内容' }

    // SQLite 的外键级联不如 Postgres 可靠，手动先清评论和点赞，避免留下孤儿数据
    await deleteAttachments({ postId: data.postId })
    await db.delete(comments).where(eq(comments.postId, data.postId))
    await db.delete(likes).where(eq(likes.postId, data.postId))
    await db.delete(posts).where(eq(posts.id, data.postId))
    return { ok: true as const }
  })

/** 发布页用：这个人还有多少附件额度、今天还能传几个 */
export const loadAttachmentUsage = createServerFn({ method: 'GET' })
  .validator((userId: number) => userId)
  .handler(async ({ data: userId }) => {
    if (!Number.isInteger(userId) || userId <= 0) return null
    return readUsage(userId)
  })

export const updateProfile = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      userId: z.number().int().positive(),
      name: z.string().trim().min(1).max(20),
      bio: z.string().trim().max(120),
    }),
  )
  .handler(async ({ data }) => {
    await db
      .update(users)
      .set({ name: data.name, bio: data.bio })
      .where(eq(users.id, data.userId))
    return { ok: true as const }
  })