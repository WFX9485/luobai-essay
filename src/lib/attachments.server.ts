/**
 * 附件在服务端（Worker）的读写：KV 存文件本体，D1 存一行元数据。
 * 只在服务端引用，不要被客户端组件 import。
 */
import { env } from 'cloudflare:workers'
import { and, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm'

import { db } from '../../db'
import { attachments } from '../../db/schema'
import {
  ALLOWED_TYPES,
  MAX_FILE_BYTES,
  MAX_TOTAL_BYTES,
  MAX_UPLOADS_PER_DAY,
  MAX_USER_BYTES,
  type AttachmentKind,
  type AttachmentMeta,
  type UsageSnapshot,
  fileExtension,
} from './attachments'

export function attachmentBucket(): KVNamespace {
  const bucket = (env as unknown as { ATTACHMENTS?: KVNamespace }).ATTACHMENTS
  if (!bucket) {
    throw new Error('附件存储没配置（wrangler.jsonc 缺少 ATTACHMENTS 的 kv_namespaces）')
  }
  return bucket
}

type Row = typeof attachments.$inferSelect

export function toAttachmentMeta(row: Row): AttachmentMeta {
  return {
    id: row.id,
    postId: row.postId === null ? null : String(row.postId),
    ownerId: String(row.ownerId),
    filename: row.filename,
    mime: row.mime,
    size: row.size,
    kind: row.kind === 'image' ? 'image' : 'doc',
    createdAt: row.createdAt.toISOString(),
  }
}

type Magic = 'zip' | 'ole' | 'jpeg' | 'png' | 'webp'

function startsWith(bytes: Uint8Array, signature: number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false
  return signature.every((value, index) => bytes[offset + index] === value)
}

/** 看文件头判断真实类型，挡住"把 .exe 改成 .png"这类假文件 */
function sniffMagic(bytes: Uint8Array): Magic | null {
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'zip'
  if (startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])) return 'zip'
  if (startsWith(bytes, [0x50, 0x4b, 0x07, 0x08])) return 'zip'
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'ole'
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg'
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png'
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'webp'
  }
  return null
}

/** 文件名只用来显示，去掉路径和奇怪字符；真正的存储 key 是随机 id */
export function sanitizeFilename(input: string, fallback = '附件'): string {
  const cleaned = input
    .replace(/[\\/:*?"<>|\r\n\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return fallback
  return cleaned.length > 80 ? cleaned.slice(0, 80) : cleaned
}

/** 北京时间当天 00:00 的时间戳 */
function beijingDayStart(now = Date.now()): number {
  const offset = 8 * 60 * 60 * 1000
  return Math.floor((now + offset) / 86_400_000) * 86_400_000 - offset
}

export type UploadCheck =
  | { ok: true; ext: string; kind: AttachmentKind; filename: string }
  | { ok: false; error: string }

/** 单个文件的类型和大小校验（配额另算） */
export function checkUploadFile(input: {
  filename: string
  mime: string
  size: number
  head: Uint8Array
}): UploadCheck {
  if (input.size <= 0) return { ok: false, error: '这个文件是空的' }
  if (input.size > MAX_FILE_BYTES) {
    return { ok: false, error: '文件超过 5 MB，请压缩后再传' }
  }

  const ext = fileExtension(input.filename)
  const allowed = ALLOWED_TYPES[ext]
  if (!allowed) return { ok: false, error: '只支持 doc、docx、ppt、pptx、jpg、png、webp' }

  // 浏览器给的 MIME 只作参考（Windows 上 docx 常常是空串），有值时必须对得上
  const mime = input.mime.trim().toLowerCase()
  if (mime && mime !== 'application/octet-stream' && !allowed.mimes.includes(mime)) {
    return { ok: false, error: `文件类型和扩展名不一致（${mime}）` }
  }

  const magic = sniffMagic(input.head)
  if (magic !== allowed.magic) {
    return { ok: false, error: '文件内容不是它声明的类型，换个文件试试' }
  }

  return { ok: true, ext, kind: allowed.kind, filename: sanitizeFilename(input.filename) }
}

export async function readUsage(ownerId: number): Promise<UsageSnapshot> {
  const [mine] = await db
    .select({
      bytes: sql<number>`coalesce(sum(${attachments.size}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(attachments)
    .where(eq(attachments.ownerId, ownerId))

  const [today] = await db
    .select({ count: sql<number>`count(*)` })
    .from(attachments)
    .where(
      and(
        eq(attachments.ownerId, ownerId),
        gte(attachments.createdAt, new Date(beijingDayStart())),
      ),
    )

  const [total] = await db
    .select({ bytes: sql<number>`coalesce(sum(${attachments.size}), 0)` })
    .from(attachments)

  return {
    usedBytes: Number(mine?.bytes ?? 0),
    todayCount: Number(today?.count ?? 0),
    totalBytes: Number(total?.bytes ?? 0),
    maxUserBytes: MAX_USER_BYTES,
    maxPerDay: MAX_UPLOADS_PER_DAY,
    maxTotalBytes: MAX_TOTAL_BYTES,
  }
}

/** 配额检查：先算清楚再决定要不要写 KV，免得白写一次又要回滚 */
export async function checkQuota(ownerId: number, size: number): Promise<string | null> {
  const usage = await readUsage(ownerId)
  if (usage.usedBytes + size > usage.maxUserBytes) {
    const left = Math.max(0, usage.maxUserBytes - usage.usedBytes)
    return `你的附件额度只剩 ${(left / 1024 / 1024).toFixed(1)} MB，删掉旧文章里的附件再传`
  }
  if (usage.todayCount >= usage.maxPerDay) {
    return `今天上传的附件已经到 ${usage.maxPerDay} 个上限，明天再传`
  }
  if (usage.totalBytes + size > usage.maxTotalBytes) {
    return '站里的附件空间快满了，先删掉一些旧附件'
  }
  return null
}

/**
 * 孤儿清理：传了文件但没发布（post_id 为空）超过 24 小时的，连带 KV 一起删。
 * 每次上传顺手清一批，省一个定时任务。
 */
export async function cleanupOrphans(limit = 20): Promise<number> {
  const before = new Date(Date.now() - 24 * 60 * 60 * 1000)
  const stale = await db
    .select({ id: attachments.id, kvKey: attachments.kvKey })
    .from(attachments)
    .where(and(isNull(attachments.postId), lt(attachments.createdAt, before)))
    .limit(limit)

  if (stale.length === 0) return 0

  const bucket = attachmentBucket()
  await Promise.all(stale.map((row) => bucket.delete(row.kvKey).catch(() => undefined)))
  await db.delete(attachments).where(
    inArray(
      attachments.id,
      stale.map((row) => row.id),
    ),
  )
  return stale.length
}

/** 删一篇文章 / 一个账号时，把它们名下的附件连 KV 一起清掉 */
export async function deleteAttachments(where: {
  postId?: number
  ownerId?: number
}): Promise<number> {
  if (where.postId === undefined && where.ownerId === undefined) return 0

  const condition =
    where.postId !== undefined
      ? eq(attachments.postId, where.postId)
      : eq(attachments.ownerId, where.ownerId as number)

  const rows = await db
    .select({ id: attachments.id, kvKey: attachments.kvKey })
    .from(attachments)
    .where(condition)
  if (rows.length === 0) return 0

  const bucket = attachmentBucket()
  await Promise.all(rows.map((row) => bucket.delete(row.kvKey).catch(() => undefined)))
  await db.delete(attachments).where(
    inArray(
      attachments.id,
      rows.map((row) => row.id),
    ),
  )
  return rows.length
}

/** 取某篇内容名下的附件（按上传顺序） */
export async function listPostAttachments(postId: number): Promise<AttachmentMeta[]> {
  const rows = await db
    .select()
    .from(attachments)
    .where(eq(attachments.postId, postId))
    .orderBy(attachments.createdAt)
  return rows.map(toAttachmentMeta)
}
