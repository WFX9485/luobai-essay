import { createFileRoute } from '@tanstack/react-router'
import { eq } from 'drizzle-orm'

import { db } from '../../../db'
import { attachments, users } from '../../../db/schema'
import { formatBytes, MAX_FILE_BYTES } from '@/lib/attachments'
import {
  attachmentBucket,
  checkQuota,
  checkUploadFile,
  cleanupOrphans,
  toAttachmentMeta,
} from '@/lib/attachments.server'

/** 浏览器没报 MIME 时，按扩展名补一个 */
const ALLOWED_MIME_FALLBACK: Record<string, string> = {
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}

/**
 * POST /api/upload
 * multipart/form-data: file + userId
 * 校验 → 写 KV（文件本体）→ 写 D1（一行元数据）→ 返回附件信息
 */
export const Route = createFileRoute('/api/upload')({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const origin = request.headers.get('origin')
        if (origin) {
          try {
            if (new URL(origin).host !== new URL(request.url).host) {
              return Response.json({ ok: false, error: '非法来源' }, { status: 403 })
            }
          } catch {
            return Response.json({ ok: false, error: '非法来源' }, { status: 403 })
          }
        }

        // 先看个头，别把上百 MB 的请求整个读进内存
        const declared = Number(request.headers.get('content-length') ?? 0)
        if (declared > MAX_FILE_BYTES + 1024 * 1024) {
          return Response.json(
            { ok: false, error: `文件超过 ${formatBytes(MAX_FILE_BYTES)}，请压缩后再传` },
            { status: 413 },
          )
        }

        let form: FormData
        try {
          form = await request.formData()
        } catch {
          return Response.json({ ok: false, error: '请求格式不对' }, { status: 400 })
        }

        const file = form.get('file')
        const userId = Number(form.get('userId'))
        if (!(file instanceof File)) {
          return Response.json({ ok: false, error: '没有收到文件' }, { status: 400 })
        }
        if (!Number.isInteger(userId) || userId <= 0) {
          return Response.json({ ok: false, error: '请先登录' }, { status: 401 })
        }

        const [me] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1)
        if (!me) {
          return Response.json({ ok: false, error: '账号不存在，请重新登录' }, { status: 401 })
        }

        const bytes = new Uint8Array(await file.arrayBuffer())
        const checked = checkUploadFile({
          filename: file.name,
          mime: file.type,
          size: bytes.byteLength,
          head: bytes.subarray(0, 16),
        })
        if (!checked.ok) {
          return Response.json({ ok: false, error: checked.error }, { status: 400 })
        }

        const quotaError = await checkQuota(userId, bytes.byteLength)
        if (quotaError) {
          return Response.json({ ok: false, error: quotaError }, { status: 413 })
        }

        const id = crypto.randomUUID()
        const kvKey = `att/${id}.${checked.ext}`

        try {
          await attachmentBucket().put(kvKey, bytes, {
            metadata: { filename: checked.filename, mime: file.type || checked.ext },
          })
        } catch {
          return Response.json({ ok: false, error: '存储写入失败，稍后再试' }, { status: 500 })
        }

        const [row] = await db
          .insert(attachments)
          .values({
            id,
            ownerId: userId,
            filename: checked.filename,
            mime: file.type || ALLOWED_MIME_FALLBACK[checked.ext] || 'application/octet-stream',
            size: bytes.byteLength,
            kind: checked.kind,
            kvKey,
          })
          .returning()

        // 顺手清一批"传了但没发布"的旧文件，失败也不影响这次上传
        await cleanupOrphans().catch(() => undefined)

        return Response.json({ ok: true, attachment: toAttachmentMeta(row) })
      },
    },
  },
})
