/**
 * 附件的公共规则：大小限制、允许的类型、大小格式化。
 * 这里不能引用数据库或 KV，客户端也要用它做上传前的预检。
 */

/** 单个文件 5 MB。KV 单值上限 25 MiB，一个文件一个 key 直存，不需要分块。 */
export const MAX_FILE_BYTES = 5 * 1024 * 1024
/** 一篇内容最多 3 个附件 */
export const MAX_FILES_PER_POST = 3
/** 每人总量 20 MB（40 人 ≈ 800 MB，KV 免费额度 1 GB 留出余量） */
export const MAX_USER_BYTES = 20 * 1024 * 1024
/** 每人每天最多传 10 个（KV 免费版每天 1000 次写入） */
export const MAX_UPLOADS_PER_DAY = 10
/** 全站总量告警线：900 MB（KV 免费 1 GB 硬顶） */
export const MAX_TOTAL_BYTES = 900 * 1024 * 1024

export type AttachmentKind = 'doc' | 'image'

export interface AttachmentMeta {
  id: string
  postId: string | null
  ownerId: string
  filename: string
  mime: string
  size: number
  kind: AttachmentKind
  createdAt: string
}

/** 发布页要显示的额度快照 */
export interface UsageSnapshot {
  usedBytes: number
  todayCount: number
  totalBytes: number
  maxUserBytes: number
  maxPerDay: number
  maxTotalBytes: number
}

interface AllowedType {
  /** 允许浏览器上报的 MIME（有些系统会给空串或 application/octet-stream） */
  mimes: string[]
  kind: AttachmentKind
  /** 文件头魔数，用于挡住"改后缀"的假文件 */
  magic: 'zip' | 'ole' | 'jpeg' | 'png' | 'webp'
}

/**
 * 只收这 8 种。刻意不收：
 * - .docm / .pptm 等带宏的 Office 文件（打开会提示宏，容易被塞恶意脚本）
 * - .svg（能内嵌脚本，挂在班站域名下有 XSS 风险）
 */
export const ALLOWED_TYPES: Record<string, AllowedType> = {
  doc: {
    mimes: ['application/msword'],
    kind: 'doc',
    magic: 'ole',
  },
  docx: {
    mimes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    kind: 'doc',
    magic: 'zip',
  },
  ppt: {
    mimes: ['application/vnd.ms-powerpoint'],
    kind: 'doc',
    magic: 'ole',
  },
  pptx: {
    mimes: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
    kind: 'doc',
    magic: 'zip',
  },
  jpg: { mimes: ['image/jpeg'], kind: 'image', magic: 'jpeg' },
  jpeg: { mimes: ['image/jpeg'], kind: 'image', magic: 'jpeg' },
  png: { mimes: ['image/png'], kind: 'image', magic: 'png' },
  webp: { mimes: ['image/webp'], kind: 'image', magic: 'webp' },
}

/** 给 <input type="file" accept="…"> 用 */
export const FILE_ACCEPT = '.doc,.docx,.ppt,.pptx,.jpg,.jpeg,.png,.webp'

/** 上传框下面的那行提示 */
export const FILE_TYPE_HINT = '支持 Word、PPT、图片（doc / docx / ppt / pptx / jpg / png / webp）'

export function fileExtension(name: string): string {
  const match = /\.([a-zA-Z0-9]+)$/.exec(name.trim())
  return match ? match[1].toLowerCase() : ''
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 附件下载地址：前端只看得到这个，看不到 KV 的真实路径 */
export function attachmentUrl(id: string): string {
  return `/api/file/${id}`
}

/** 上传前在浏览器里先拦一遍，省一次失败请求；服务端还会再校验一次 */
export function checkFileBeforeUpload(file: { name: string; type: string; size: number }): string | null {
  if (file.size <= 0) return '这个文件是空的'
  if (file.size > MAX_FILE_BYTES) {
    return `文件超过 ${formatBytes(MAX_FILE_BYTES)}，请压缩后再传`
  }
  const ext = fileExtension(file.name)
  const allowed = ALLOWED_TYPES[ext]
  if (!allowed) return '只支持 doc、docx、ppt、pptx、jpg、png、webp'
  return null
}
