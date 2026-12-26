import { Link, createFileRoute, useNavigate } from '@tanstack/react-router'
import {
  BookOpenText,
  FileText,
  ImageIcon,
  Lightbulb,
  Loader2,
  Paperclip,
  X,
} from 'lucide-react'
import * as React from 'react'
import { toast } from 'sonner'

import { Markdown } from '@/components/markdown'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { BOARDS, type BoardId } from '@/data/fixtures'
import {
  FILE_ACCEPT,
  FILE_TYPE_HINT,
  MAX_FILES_PER_POST,
  MAX_FILE_BYTES,
  attachmentUrl,
  checkFileBeforeUpload,
  formatBytes,
  type AttachmentMeta,
  type UsageSnapshot,
} from '@/lib/attachments'
import { useForum } from '@/lib/forum-store'
import { cn } from '@/lib/utils'
import { htmlToMarkdown } from '@/lib/word-paste'

export const Route = createFileRoute('/new')({
  head: () => ({ meta: [{ title: '发布 · 落白书屋' }] }),
  component: NewPostPage,
})

function NewPostPage() {
  const { currentUser, createPost, ready, uploadAttachment, removeAttachment, attachmentUsage } =
    useForum()
  const navigate = useNavigate()
  const [board, setBoard] = React.useState<BoardId>('essay')
  const [category, setCategory] = React.useState(BOARDS.essay.categories[0])
  const [title, setTitle] = React.useState('')
  const [content, setContent] = React.useState('')
  const [tags, setTags] = React.useState('')
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [pending, setPending] = React.useState(false)
  const [mode, setMode] = React.useState<'edit' | 'preview'>('edit')
  const [files, setFiles] = React.useState<AttachmentMeta[]>([])
  const [uploading, setUploading] = React.useState(false)
  const [usage, setUsage] = React.useState<UsageSnapshot | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  // 进页面先看一眼额度，好让学生知道还能传多少
  React.useEffect(() => {
    if (!currentUser) return
    let alive = true
    attachmentUsage()
      .then((next) => {
        if (alive) setUsage(next)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // attachmentUsage 是每次 render 新建的闭包，只在换账号时重取
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id])

  if (!ready) {
    return (
      <div className="mx-auto max-w-reading px-4 py-24 text-center text-muted-foreground">
        正在加载…
      </div>
    )
  }

  if (!currentUser) {
    return (
      <div className="mx-auto max-w-reading px-4 py-24 text-center">
        <h1 className="font-display text-2xl font-bold">登录后才能发布</h1>
        <p className="mt-2 text-muted-foreground">用班级账号登录，分享你的作文或素材。</p>
        <div className="mt-6 flex justify-center gap-3">
          <Button asChild>
            <Link to="/login">登录</Link>
          </Button>
          <Button asChild variant="outline">
            <Link to="/register">注册账号</Link>
          </Button>
        </div>
      </div>
    )
  }

  const pickBoard = (b: BoardId) => {
    setBoard(b)
    setCategory(BOARDS[b].categories[0])
  }

  /* 从 Word / WPS 直接粘贴时，把加粗、斜体、红蓝字、黄色高亮转成站内的 Markdown。
     读不到富文本（手机上常见）就放行默认粘贴，只丢格式、不丢字。 */
  const handlePaste = (event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const html = event.clipboardData.getData('text/html')
    if (!html) return

    const markdown = htmlToMarkdown(html).trim()
    if (!markdown) return

    const plain = event.clipboardData.getData('text/plain').trim()
    const styled = markdown !== plain

    event.preventDefault()
    const textarea = event.currentTarget
    textarea.focus()

    // 走 execCommand 是为了保住 Ctrl+Z，直接改 state 会丢掉撤销栈
    if (!document.execCommand('insertText', false, markdown)) {
      const start = textarea.selectionStart ?? content.length
      const end = textarea.selectionEnd ?? content.length
      setContent(content.slice(0, start) + markdown + content.slice(end))
    }

    // 粘完直接给排版结果：学生看到的应该是排好的版面，
    // 而不是满屏 ** 和 {红:}，想改再点回「编辑」
    setMode('preview')
    if (styled) {
      toast('已按班级格式整理', {
        description: '保留加粗、斜体、红蓝字和黄色高亮；字体、字号、居中不会带过来',
      })
    }
  }

  const pickFiles = async (picked: FileList | null) => {
    if (!picked || picked.length === 0) return

    const room = MAX_FILES_PER_POST - files.length
    if (room <= 0) {
      toast.error(`一篇内容最多带 ${MAX_FILES_PER_POST} 个附件`)
      return
    }

    const list = Array.from(picked).slice(0, room)
    if (picked.length > room) {
      toast(`一次最多再传 ${room} 个`, { description: '多的文件没有传上去' })
    }

    setUploading(true)
    try {
      for (const file of list) {
        const localError = checkFileBeforeUpload(file)
        if (localError) {
          toast.error(`${file.name}：${localError}`)
          continue
        }
        try {
          const meta = await uploadAttachment(file)
          setFiles((prev) => [...prev, meta])
        } catch (error) {
          toast.error(file.name, {
            description: error instanceof Error ? error.message : '上传失败',
          })
        }
      }
      setUsage(await attachmentUsage())
    } catch {
      // 额度刷新失败不影响已经传上去的文件
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const dropFile = async (meta: AttachmentMeta) => {
    try {
      await removeAttachment(meta.id)
      setFiles((prev) => prev.filter((f) => f.id !== meta.id))
      setUsage(await attachmentUsage())
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '删除失败')
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const next: Record<string, string> = {}
    if (!title.trim()) next.title = '请填写标题'
    if (content.trim().length < 10) next.content = '正文至少 10 个字'
    setErrors(next)
    if (Object.keys(next).length) return

    setPending(true)
    try {
      const post = await createPost({
        board,
        category,
        title: title.trim(),
        content: content.trim(),
        tags: tags.split(/[,，\s]+/).filter(Boolean).slice(0, 5),
        attachmentIds: files.map((f) => f.id),
      })
      toast.success('发布成功')
      navigate({ to: '/post/$postId', params: { postId: post.id } })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '发布失败，请稍后再试')
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="mx-auto max-w-reading px-4 py-10 sm:px-6">
      <h1 className="font-display text-3xl font-bold">发布新内容</h1>
      <form onSubmit={submit} className="mt-8 space-y-6" noValidate>
        <fieldset>
          <legend className="mb-2 text-sm font-medium">发布到</legend>
          <div className="grid grid-cols-2 gap-3">
            {(Object.keys(BOARDS) as BoardId[]).map((b) => {
              const Icon = b === 'essay' ? BookOpenText : Lightbulb
              return (
                <button
                  key={b}
                  type="button"
                  onClick={() => pickBoard(b)}
                  aria-pressed={board === b}
                  className={cn(
                    'flex items-center gap-3 rounded-lg border bg-card p-4 text-left transition-colors motion-reduce:transition-none',
                    board === b ? 'border-primary ring-1 ring-primary' : 'hover:border-primary/50',
                  )}
                >
                  <Icon className="size-5 text-primary" />
                  <span>
                    <span className="block font-medium">{BOARDS[b].name}</span>
                    <span className="text-xs text-muted-foreground">
                      {b === 'essay' ? '完整的作文作品' : '名言、事例、好句'}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-2 text-sm font-medium">分类</legend>
          <div className="flex flex-wrap gap-2">
            {BOARDS[board].categories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                aria-pressed={category === c}
                className={cn(
                  'rounded-full border px-3 py-1 text-sm',
                  category === c ? 'border-primary bg-primary text-primary-foreground' : 'bg-card',
                )}
              >
                {c}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="space-y-2">
          <Label htmlFor="title">标题</Label>
          <Input
            id="title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={board === 'essay' ? '给你的作文起个题目' : '例如：关于“坚持”的名言'}
            aria-invalid={!!errors.title}
            maxLength={60}
          />
          {errors.title && <p className="text-sm text-destructive">{errors.title}</p>}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="content">正文</Label>
            <div className="flex gap-0.5 rounded-md border bg-muted p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode('edit')}
                aria-pressed={mode === 'edit'}
                className={cn(
                  'rounded px-2.5 py-1 transition-colors',
                  mode === 'edit' ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground',
                )}
              >
                编辑
              </button>
              <button
                type="button"
                onClick={() => setMode('preview')}
                aria-pressed={mode === 'preview'}
                className={cn(
                  'rounded px-2.5 py-1 transition-colors',
                  mode === 'preview'
                    ? 'bg-background font-medium shadow-sm'
                    : 'text-muted-foreground',
                )}
              >
                预览
              </button>
            </div>
          </div>

          {mode === 'edit' ? (
            <Textarea
              id="content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={12}
              placeholder={
                board === 'essay'
                  ? '粘贴或输入作文正文…支持 Markdown，例如 **加粗**、> 引用、- 列表'
                  : '写下素材内容，可附上适用主题和使用示例'
              }
              aria-invalid={!!errors.content}
              className="leading-7"
              onPaste={handlePaste}
            />
          ) : (
            <div className="min-h-[19rem] rounded-lg border bg-card px-4 py-3">
              {content.trim() ? (
                <Markdown content={content} className="text-[1.05rem] leading-8" />
              ) : (
                <p className="text-sm text-muted-foreground">还没有内容，切回「编辑」开始写。</p>
              )}
            </div>
          )}

          <div className="space-y-1 text-xs leading-6 text-muted-foreground">
            <p className="font-medium text-foreground">
              直接从 Word / WPS 复制粘贴就行
            </p>
            <p>
              加粗、斜体、红字、蓝字、黄色高亮会保留；字体、字号、居中、缩进不会带过来，站点按统一样式排版。
            </p>
            <p>
              也可以手写 Markdown：**加粗**、*斜体*、&gt; 引用、- 列表、## 小标题、`代码`；额外支持
              ==高亮==、{'{红:文字}'}，符号全角半角都行（红、蓝、黄、绿、橙、紫、灰）。
            </p>
          </div>
          <div className="flex justify-between text-xs text-muted-foreground">
            <span className="text-destructive">{errors.content}</span>
            <span>{content.length} 字</span>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="tags">标签</Label>
          <Input
            id="tags"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="用空格或逗号分隔，最多 5 个，如：成长 亲情"
          />
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="attachments">附件（可选）</Label>
            {usage && (
              <span className="text-xs text-muted-foreground">
                已用 {formatBytes(usage.usedBytes)} / {formatBytes(usage.maxUserBytes)}
                {usage.todayCount > 0 && ` · 今天已传 ${usage.todayCount} / ${usage.maxPerDay} 个`}
              </span>
            )}
          </div>

          <label
            htmlFor="attachments"
            className={cn(
              'flex cursor-pointer items-center gap-2 rounded-lg border border-dashed bg-card px-4 py-3 text-sm text-muted-foreground transition-colors hover:border-primary/60',
              (uploading || files.length >= MAX_FILES_PER_POST) && 'cursor-not-allowed opacity-60',
            )}
          >
            {uploading ? (
              <Loader2 className="size-4 animate-spin text-primary" />
            ) : (
              <Paperclip className="size-4 text-primary" />
            )}
            <span>
              {uploading
                ? '正在上传…'
                : files.length >= MAX_FILES_PER_POST
                  ? `已经传了 ${MAX_FILES_PER_POST} 个，删掉一个才能再传`
                  : '点击选择文件（可多选）'}
            </span>
          </label>
          <input
            ref={fileInputRef}
            id="attachments"
            type="file"
            accept={FILE_ACCEPT}
            multiple
            disabled={uploading || files.length >= MAX_FILES_PER_POST}
            onChange={(e) => void pickFiles(e.target.files)}
            className="sr-only"
          />
          <p className="text-xs leading-6 text-muted-foreground">
            {FILE_TYPE_HINT}；单个不超过 {formatBytes(MAX_FILE_BYTES)}，一篇最多{' '}
            {MAX_FILES_PER_POST} 个。附件只给同学下载，不会出现在正文里。
          </p>

          {files.length > 0 && (
            <ul className="space-y-2">
              {files.map((file) => (
                <li
                  key={file.id}
                  className="flex items-center gap-3 rounded-lg border bg-card px-3 py-2"
                >
                  {file.kind === 'image' ? (
                    <img
                      src={attachmentUrl(file.id)}
                      alt=""
                      className="size-9 shrink-0 rounded object-cover"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none'
                      }}
                    />
                  ) : (
                    <FileText className="size-5 shrink-0 text-primary" />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{file.filename}</span>
                    <span className="text-xs text-muted-foreground">{formatBytes(file.size)}</span>
                  </span>
                  {file.kind === 'image' && <ImageIcon className="size-4 shrink-0 text-muted-foreground" />}
                  <button
                    type="button"
                    aria-label={`移除 ${file.filename}`}
                    onClick={() => void dropFile(file)}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                  >
                    <X className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => navigate({ to: '/' })}>
            取消
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? '发布中…' : '发布'}
          </Button>
        </div>
      </form>
    </div>
  )
}
