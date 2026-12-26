import { createFileRoute } from '@tanstack/react-router'
import { eq } from 'drizzle-orm'

import { db } from '../../../../db'
import { attachments, users } from '../../../../db/schema'
import { attachmentBucket } from '@/lib/attachments.server'

/**
 * GET    /api/file/:id          → 从 KV 取文件流回浏览器
 * DELETE /api/file/:id  { userId } → 上传者（或老师）撤掉自己刚传的附件
 *
 * 前端只看得到这个地址，看不到 KV 的真实 key。
 * 图片允许 inline 显示（配合 nosniff 和 sandbox CSP）；Office 文件一律强制下载，
 * 免得有人把 .html 改名成 .doc 挂在班站域名下执行脚本。
 */
export const Route = createFileRoute('/api/file/$id')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const [row] = await db
          .select()
          .from(attachments)
          .where(eq(attachments.id, params.id))
          .limit(1)
        if (!row) return new Response('附件不存在', { status: 404 })

        const object = await attachmentBucket().get(row.kvKey, 'arrayBuffer')
        if (!object) return new Response('附件内容已丢失', { status: 404 })

        const isImage = row.kind === 'image'
        const forceDownload = !isImage || new URL(request.url).searchParams.get('download') === '1'
        const asciiName = row.filename.replace(/[^\x20-\x7e]/g, '_') || 'file'

        const headers = new Headers({
          'Content-Type': isImage && !forceDownload ? row.mime : 'application/octet-stream',
          'Content-Length': String(object.byteLength),
          'Content-Disposition': `${forceDownload ? 'attachment' : 'inline'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
          'Cache-Control': 'private, max-age=31536000, immutable',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        })

        return new Response(object, { status: 200, headers })
      },

      DELETE: async ({ request, params }) => {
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

        let payload: unknown
        try {
          payload = await request.json()
        } catch {
          return Response.json({ ok: false, error: '请求格式不对' }, { status: 400 })
        }
        const userId = Number((payload as { userId?: unknown } | null)?.userId)
        if (!Number.isInteger(userId) || userId <= 0) {
          return Response.json({ ok: false, error: '请先登录' }, { status: 401 })
        }

        const [row] = await db
          .select()
          .from(attachments)
          .where(eq(attachments.id, params.id))
          .limit(1)
        if (!row) return Response.json({ ok: true })

        const [me] = await db
          .select({ id: users.id, role: users.role })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1)
        if (!me) return Response.json({ ok: false, error: '账号不存在' }, { status: 401 })
        if (row.ownerId !== userId && me.role !== 'teacher') {
          return Response.json({ ok: false, error: '只能删除自己上传的附件' }, { status: 403 })
        }

        await attachmentBucket().delete(row.kvKey).catch(() => undefined)
        await db.delete(attachments).where(eq(attachments.id, row.id))
        return Response.json({ ok: true })
      },
    },
  },
})
