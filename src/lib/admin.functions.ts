import { createServerFn } from '@tanstack/react-start'
import { timingSafeEqual } from 'node:crypto'
import JSZip from 'jszip'
import { asc, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'

import { db } from '../../db'
import { attachments, comments, likes, posts, users } from '../../db/schema'
import { attachmentBucket, deleteAttachments } from './attachments.server'

/**
 * 管理员密码从环境变量 ADMIN_PASSWORD 读取。
 * 后台不使用 Cookie / 会话，每一次请求都必须带上密码，服务端逐次校验。
 */
function passwordMatches(input: string): boolean {
  const expected = (process.env.ADMIN_PASSWORD ?? '').trim()
  if (!expected) return false
  const a = Buffer.from(input, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export interface AdminUserRow {
  id: string
  name: string
  username: string
  role: string
  createdAt: string
  postCount: number
  commentCount: number
  attachmentCount: number
  attachmentBytes: number
}

export interface AdminPostRow {
  id: string
  title: string
  board: string
  category: string
  authorName: string
  authorUsername: string
  createdAt: string
  tags: string[]
  content: string
  commentCount: number
  likeCount: number
  attachmentCount: number
}

export interface AdminData {
  stats: {
    users: number
    posts: number
    comments: number
    likes: number
    postsThisWeek: number
    attachments: number
    attachmentBytes: number
  }
  users: AdminUserRow[]
  posts: AdminPostRow[]
}

export const adminLogin = createServerFn({ method: 'POST' })
  .validator(z.object({ password: z.string().min(1).max(200) }))
  .handler(async ({ data }) => {
    if (!passwordMatches(data.password)) {
      return { ok: false as const, error: '密码不正确' }
    }
    return { ok: true as const }
  })

export const loadAdminData = createServerFn({ method: 'POST' })
  .validator(z.object({ password: z.string().min(1).max(200) }))
  .handler(async ({ data }): Promise<{ ok: false; error: string } | ({ ok: true } & AdminData)> => {
    if (!passwordMatches(data.password)) return { ok: false as const, error: '密码不正确' }

    const [userRows, postRows, commentRows, likeRows, attachmentRows] = await Promise.all([
      db.select().from(users).orderBy(asc(users.id)),
      db.select().from(posts).orderBy(desc(posts.createdAt)),
      db.select().from(comments),
      db.select().from(likes),
      db.select().from(attachments).orderBy(asc(attachments.createdAt)),
    ])

    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
    const nameById = new Map(userRows.map((u) => [u.id, u]))

    const adminUsers: AdminUserRow[] = userRows.map((u) => ({
      id: String(u.id),
      name: u.name,
      username: u.username,
      role: u.role,
      createdAt: u.createdAt.toISOString(),
      postCount: postRows.filter((p) => p.authorId === u.id).length,
      commentCount: commentRows.filter((c) => c.authorId === u.id).length,
      attachmentCount: attachmentRows.filter((a) => a.ownerId === u.id).length,
      attachmentBytes: attachmentRows
        .filter((a) => a.ownerId === u.id)
        .reduce((sum, a) => sum + a.size, 0),
    }))

    const adminPosts: AdminPostRow[] = postRows.map((p) => {
      const author = nameById.get(p.authorId)
      return {
        id: String(p.id),
        title: p.title,
        board: p.board,
        category: p.category,
        authorName: author?.name ?? '（已删除用户）',
        authorUsername: author?.username ?? '-',
        createdAt: p.createdAt.toISOString(),
        tags: p.tags ?? [],
        content: p.content,
        commentCount: commentRows.filter((c) => c.postId === p.id).length,
        likeCount: likeRows.filter((l) => l.postId === p.id).length,
        attachmentCount: attachmentRows.filter((a) => a.postId === p.id).length,
      }
    })

    return {
      ok: true as const,
      stats: {
        users: userRows.length,
        posts: postRows.length,
        comments: commentRows.length,
        likes: likeRows.length,
        postsThisWeek: postRows.filter((p) => p.createdAt.getTime() >= weekAgo).length,
        attachments: attachmentRows.length,
        attachmentBytes: attachmentRows.reduce((sum, a) => sum + a.size, 0),
      },
      users: adminUsers,
      posts: adminPosts,
    }
  })

export const adminDeletePost = createServerFn({ method: 'POST' })
  .validator(z.object({ password: z.string().min(1).max(200), postId: z.number().int().positive() }))
  .handler(async ({ data }) => {
    if (!passwordMatches(data.password)) return { ok: false as const, error: '密码不正确' }
    const [row] = await db.select().from(posts).where(eq(posts.id, data.postId)).limit(1)
    if (!row) return { ok: false as const, error: '内容不存在，可能已被删除' }
    // 先清子表，再删文章（SQLite 的级联删除不够可靠）；附件连 KV 一起删
    await deleteAttachments({ postId: data.postId })
    await db.delete(comments).where(eq(comments.postId, data.postId))
    await db.delete(likes).where(eq(likes.postId, data.postId))
    await db.delete(posts).where(eq(posts.id, data.postId))
    return { ok: true as const }
  })

export const adminDeleteUser = createServerFn({ method: 'POST' })
  .validator(z.object({ password: z.string().min(1).max(200), userId: z.number().int().positive() }))
  .handler(async ({ data }) => {
    if (!passwordMatches(data.password)) return { ok: false as const, error: '密码不正确' }
    const [row] = await db.select().from(users).where(eq(users.id, data.userId)).limit(1)
    if (!row) return { ok: false as const, error: '账号不存在，可能已被删除' }

    // 先清掉这个人的点赞、评论、附件和文章，最后删账号
    await deleteAttachments({ ownerId: data.userId })
    await db.delete(likes).where(eq(likes.userId, data.userId))
    await db.delete(comments).where(eq(comments.authorId, data.userId))
    await db.delete(posts).where(eq(posts.authorId, data.userId))
    await db.delete(users).where(eq(users.id, data.userId))
    return { ok: true as const }
  })

/** 清空某个人的附件（KV + 元数据），文章正文和别人给他的评论都不动 */
export const adminClearUserAttachments = createServerFn({ method: 'POST' })
  .validator(z.object({ password: z.string().min(1).max(200), userId: z.number().int().positive() }))
  .handler(async ({ data }) => {
    if (!passwordMatches(data.password)) return { ok: false as const, error: '密码不正确' }
    const rows = await db
      .select({ id: attachments.id, kvKey: attachments.kvKey })
      .from(attachments)
      .where(eq(attachments.ownerId, data.userId))
    if (rows.length === 0) return { ok: true as const, removed: 0 }

    const bucket = attachmentBucket()
    await Promise.all(rows.map((row) => bucket.delete(row.kvKey).catch(() => undefined)))
    await db.delete(attachments).where(
      inArray(
        attachments.id,
        rows.map((row) => row.id),
      ),
    )
    return { ok: true as const, removed: rows.length }
  })

function safeFileName(input: string, fallback: string): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
  return cleaned || fallback
}

function csvCell(value: string | number): string {
  const text = String(value ?? '')
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const adminExportBackup = createServerFn({ method: 'POST' })
  .validator(z.object({ password: z.string().min(1).max(200) }))
  .handler(async ({ data }) => {
    if (!passwordMatches(data.password)) return { ok: false as const, error: '密码不正确' }

    const [userRows, postRows, commentRows, likeRows, attachmentRows] = await Promise.all([
      db.select().from(users).orderBy(asc(users.id)),
      db.select().from(posts).orderBy(asc(posts.id)),
      db.select().from(comments).orderBy(asc(comments.id)),
      db.select().from(likes),
      db.select().from(attachments).orderBy(asc(attachments.createdAt)),
    ])
    const nameById = new Map(userRows.map((u) => [u.id, u]))

    const zip = new JSZip()

    // 1. 结构化全量数据，方便以后导入或做统计分析
    zip.file(
      'posts.json',
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          users: userRows.map((u) => ({
            id: u.id,
            name: u.name,
            username: u.username,
            role: u.role,
            bio: u.bio,
            createdAt: u.createdAt,
          })),
          posts: postRows.map((p) => ({
            id: p.id,
            authorId: p.authorId,
            authorName: nameById.get(p.authorId)?.name ?? null,
            board: p.board,
            category: p.category,
            title: p.title,
            content: p.content,
            tags: p.tags ?? [],
            createdAt: p.createdAt,
            comments: commentRows
              .filter((c) => c.postId === p.id)
              .map((c) => ({
                id: c.id,
                authorName: nameById.get(c.authorId)?.name ?? null,
                content: c.content,
                createdAt: c.createdAt,
              })),
            likes: likeRows.filter((l) => l.postId === p.id).length,
            attachments: attachmentRows
              .filter((a) => a.postId === p.id)
              .map((a) => ({ filename: a.filename, size: a.size, kind: a.kind })),
          })),
        },
        null,
        2,
      ),
    )

    // 2. 每篇文章一个 Markdown 文件，直接用记事本就能看、能打印
    const usedNames = new Set<string>()
    for (const p of postRows) {
      const author = nameById.get(p.authorId)
      const folder = p.board === 'material' ? '素材积累' : '作文分享'
      let base = safeFileName(p.title, `未命名-${p.id}`)
      if (usedNames.has(`${folder}/${base}`)) base = `${base}-${p.id}`
      usedNames.add(`${folder}/${base}`)
      const meta = [
        `# ${p.title}`,
        '',
        `- 作者：${author?.name ?? '（已删除用户）'}（${author?.username ?? '-'}）`,
        `- 板块：${folder}`,
        `- 分类：${p.category}`,
        `- 标签：${(p.tags ?? []).join('、') || '无'}`,
        `- 发布时间：${p.createdAt.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`,
        '',
        '---',
        '',
      ].join('\n')
      const body = p.content.replace(/\r\n/g, '\n')
      const postComments = commentRows.filter((c) => c.postId === p.id)
      const commentBlock = postComments.length
        ? `\n\n---\n\n## 评论（${postComments.length}）\n\n${postComments
            .map(
              (c) =>
                `- **${nameById.get(c.authorId)?.name ?? '匿名'}**：${c.content.replace(/\n/g, ' ')}`,
            )
            .join('\n')}`
        : ''
      zip.file(`${folder}/${base}.md`, `${meta}${body}${commentBlock}`)
    }

    // 3. 两个 CSV，方便用 Excel 打开核对
    zip.file(
      'users.csv',
      '\uFEFF' +
        ['id,姓名,用户名,身份,注册时间,文章数']
          .concat(
            userRows.map((u) =>
              [
                u.id,
                csvCell(u.name),
                csvCell(u.username),
                u.role === 'teacher' ? '老师' : '学生',
                u.createdAt.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }),
                postRows.filter((p) => p.authorId === u.id).length,
              ].join(','),
            ),
          )
          .join('\n'),
    )
    zip.file(
      'comments.csv',
      '\uFEFF' +
        ['id,文章,评论人,内容,时间']
          .concat(
            commentRows.map((c) => {
              const post = postRows.find((p) => p.id === c.postId)
              return [
                c.id,
                csvCell(post?.title ?? '（文章已删除）'),
                csvCell(nameById.get(c.authorId)?.name ?? '匿名'),
                csvCell(c.content),
                c.createdAt.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }),
              ].join(',')
            }),
          )
          .join('\n'),
    )

    zip.file(
      '说明.txt',
      [
        '落白书屋 · 数据备份',
        `导出时间：${new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`,
        '',
        `文件夹说明：`,
        '  作文分享/、素材积累/  每篇文章一个 Markdown 文件，可用记事本或 Typora 打开',
        '  posts.json            全量结构化数据，含文章、评论、点赞数、附件文件名',
        '  users.csv             账号列表',
        '  comments.csv          全部评论',
        '',
        `本次备份包含：${userRows.length} 个账号、${postRows.length} 篇文章、${commentRows.length} 条评论`,
        `附件（Word / PPT / 图片）不在这个压缩包里：文件本体存在 Cloudflare KV，`,
        `这里只记了文件名和大小（共 ${attachmentRows.length} 个）。需要原文件请在站内下载。`,
      ].join('\n'),
    )

    const base64 = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' })
    const stamp = new Date().toLocaleString('zh-CN', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    })
    const fileName = `落白书屋备份-${stamp.replace(/[/: ]/g, '-').replace(/-$/, '')}.zip`

    return {
      ok: true as const,
      fileName,
      base64,
      counts: { users: userRows.length, posts: postRows.length, comments: commentRows.length },
    }
  })