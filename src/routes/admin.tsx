import { createFileRoute } from '@tanstack/react-router'
import * as React from 'react'
import { toast } from 'sonner'

import { Markdown } from '@/components/markdown'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  adminClearUserAttachments,
  adminDeletePost,
  adminDeleteUser,
  adminExportBackup,
  adminLogin,
  loadAdminData,
  type AdminData,
  type AdminPostRow,
} from '@/lib/admin.functions'
import { formatBytes } from '@/lib/attachments'

export const Route = createFileRoute('/admin')({
  head: () => ({
    meta: [{ title: '后台管理 · 落白书屋' }, { name: 'robots', content: 'noindex, nofollow' }],
  }),
  component: AdminPage,
})

function formatTime(iso: string) {
  // 数据库存的是 UTC，这里换算成北京时间（GMT+8）显示
  const d = new Date(new Date(iso).getTime() + 8 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

function downloadBase64(name: string, base64: string) {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
  const blob = new Blob([bytes], { type: 'application/zip' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

type ConfirmTarget =
  | { kind: 'post'; id: number; title: string; extra: string }
  | { kind: 'user'; id: number; title: string; extra: string }
  | null

function AdminPage() {
  // 密码只放在内存里，刷新页面或关闭标签页就没了，不做任何持久化
  const [password, setPassword] = React.useState('')
  const [draft, setDraft] = React.useState('')
  const [authed, setAuthed] = React.useState(false)
  const [data, setData] = React.useState<AdminData | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [loginError, setLoginError] = React.useState('')
  const [query, setQuery] = React.useState('')
  const [confirm, setConfirm] = React.useState<ConfirmTarget>(null)
  const [busy, setBusy] = React.useState(false)
  const [preview, setPreview] = React.useState<AdminPostRow | null>(null)

  const load = React.useCallback(async (pwd: string) => {
    setLoading(true)
    try {
      const res = await loadAdminData({ data: { password: pwd } })
      if (!res.ok) {
        toast.error(res.error)
        setData(null)
        return
      }
      setData(res)
    } catch {
      toast.error('读取失败，请检查网络后重试')
    } finally {
      setLoading(false)
    }
  }, [])

  const login = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft.trim()) {
      setLoginError('请输入密码')
      return
    }
    setLoginError('')
    setLoading(true)
    try {
      const res = await adminLogin({ data: { password: draft } })
      if (!res.ok) {
        setLoginError(res.error)
        return
      }
      setPassword(draft)
      setDraft('')
      setAuthed(true)
      await load(draft)
    } catch {
      setLoginError('登录失败，请检查网络后重试')
    } finally {
      setLoading(false)
    }
  }

  const doDelete = async () => {
    if (!confirm) return
    setBusy(true)
    try {
      const res =
        confirm.kind === 'post'
          ? await adminDeletePost({ data: { password, postId: confirm.id } })
          : await adminDeleteUser({ data: { password, userId: confirm.id } })
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success(confirm.kind === 'post' ? '文章已删除' : '账号已删除')
      setConfirm(null)
      await load(password)
    } catch {
      toast.error('操作失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const clearAttachments = async (userId: number) => {
    setBusy(true)
    try {
      const res = await adminClearUserAttachments({ data: { password, userId } })
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      toast.success(res.removed > 0 ? `已清空 ${res.removed} 个附件` : '这个人没有附件')
      await load(password)
    } catch {
      toast.error('操作失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  const exportBackup = async () => {
    setBusy(true)
    try {
      const res = await adminExportBackup({ data: { password } })
      if (!res.ok) {
        toast.error(res.error)
        return
      }
      downloadBase64(res.fileName, res.base64)
      toast.success(
        `已导出 ${res.counts.posts} 篇文章、${res.counts.users} 个账号、${res.counts.comments} 条评论`,
      )
    } catch {
      toast.error('导出失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  if (!authed) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md items-center px-4">
        <Card className="w-full">
          <CardHeader>
            <CardTitle className="font-display text-2xl">后台管理</CardTitle>
            <CardDescription>请输入管理员密码。为安全起见，不保存登录状态。</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={login} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="admin-password">管理员密码</Label>
                <Input
                  id="admin-password"
                  type="password"
                  autoComplete="off"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="请输入密码"
                  aria-invalid={!!loginError}
                />
                {loginError && <p className="text-sm text-destructive">{loginError}</p>}
              </div>
              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? '验证中…' : '进入后台'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    )
  }

  const posts = data?.posts ?? []
  const filteredPosts = query.trim()
    ? posts.filter((p) => {
        const q = query.trim().toLowerCase()
        return (
          p.title.toLowerCase().includes(q) ||
          p.authorName.toLowerCase().includes(q) ||
          p.authorUsername.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        )
      })
    : posts

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold">后台管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            刷新页面即退出登录；删除操作不可恢复，建议先导出备份。
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => load(password)} disabled={loading}>
            {loading ? '读取中…' : '刷新数据'}
          </Button>
          <Button variant="ghost" onClick={() => { setAuthed(false); setData(null); setPassword('') }}>
            退出
          </Button>
        </div>
      </div>

      {data && (
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            ['学生账号', data.stats.users],
            ['文章总数', data.stats.posts],
            ['近 7 天新增', data.stats.postsThisWeek],
            ['评论总数', data.stats.comments],
            ['点赞总数', data.stats.likes],
            [`附件 ${formatBytes(data.stats.attachmentBytes)}`, data.stats.attachments],
          ].map(([label, value]) => (
            <Card key={String(label)}>
              <CardContent className="py-4">
                <div className="text-2xl font-semibold">{value}</div>
                <div className="text-xs text-muted-foreground">{label}</div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Tabs defaultValue="posts" className="mt-8">
        <TabsList>
          <TabsTrigger value="posts">文章管理</TabsTrigger>
          <TabsTrigger value="users">账户管理</TabsTrigger>
          <TabsTrigger value="backup">数据备份</TabsTrigger>
        </TabsList>

        <TabsContent value="posts" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">全部文章（{posts.length}）</CardTitle>
              <div className="pt-2">
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="按标题、作者或分类搜索"
                />
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>标题</TableHead>
                      <TableHead>作者</TableHead>
                      <TableHead>板块</TableHead>
                      <TableHead>评论/赞</TableHead>
                      <TableHead>时间</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredPosts.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="max-w-[22rem]">
                          <button
                            type="button"
                            className="truncate text-left font-medium hover:text-primary hover:underline"
                            onClick={() => setPreview(p)}
                          >
                            {p.title}
                          </button>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{p.authorName}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {p.board === 'material' ? '素材' : '作文'} · {p.category}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {p.commentCount} / {p.likeCount}
                          {p.attachmentCount > 0 ? ` · 附件 ${p.attachmentCount}` : ''}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {formatTime(p.createdAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            onClick={() =>
                              setConfirm({
                                kind: 'post',
                                id: Number(p.id),
                                title: p.title,
                                extra: `${p.authorName} · ${p.commentCount} 条评论`,
                              })
                            }
                          >
                            删除
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {!filteredPosts.length && (
                      <TableRow>
                        <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                          {query ? '没有匹配的文章' : '还没有人发布内容'}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="users" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">全部账号（{data?.users.length ?? 0}）</CardTitle>
              <CardDescription>
                删除账号会同时删除他发布的文章、评论、点赞和附件；「清空附件」只删文件，文章正文保留。
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>姓名</TableHead>
                      <TableHead>用户名</TableHead>
                      <TableHead>文章/评论</TableHead>
                      <TableHead>附件</TableHead>
                      <TableHead>注册时间</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(data?.users ?? []).map((u) => (
                      <TableRow key={u.id}>
                        <TableCell className="whitespace-nowrap font-medium">{u.name}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {u.username}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {u.postCount} / {u.commentCount}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {u.attachmentCount > 0
                            ? `${u.attachmentCount} 个 · ${formatBytes(u.attachmentBytes)}`
                            : '—'}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {formatTime(u.createdAt)}
                        </TableCell>
                        <TableCell className="text-right">
                          {u.attachmentCount > 0 && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => void clearAttachments(Number(u.id))}
                            >
                              清空附件
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive hover:text-destructive"
                            onClick={() =>
                              setConfirm({
                                kind: 'user',
                                id: Number(u.id),
                                title: u.name,
                                extra: `用户名 ${u.username} · ${u.postCount} 篇文章`,
                              })
                            }
                          >
                            删除
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                    {!data?.users.length && (
                      <TableRow>
                        <TableCell colSpan={6} className="py-10 text-center text-muted-foreground">
                          还没有注册账号
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="backup" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">导出全部数据</CardTitle>
              <CardDescription>
                打包成一个 zip：每篇文章一个 Markdown 文件、全量 JSON、账号和评论 CSV。下载后请自行保存到硬盘或网盘。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Button onClick={exportBackup} disabled={busy}>
                {busy ? '打包中…' : '下载备份'}
              </Button>
              <p className="text-sm text-muted-foreground">
                当前数据：{data?.stats.posts ?? 0} 篇文章、
                {data?.stats.users ?? 0} 个账号、{data?.stats.comments ?? 0} 条评论。
              </p>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={!!confirm} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {confirm?.kind === 'post' ? '确定删除这篇文章？' : '确定删除这个账号？'}
            </DialogTitle>
            <DialogDescription>
              《{confirm?.title}》{confirm?.extra ? ` · ${confirm.extra}` : ''}
              <br />
              删除后无法恢复，
              {confirm?.kind === 'post' ? '文章下的评论和点赞会一起删除。' : '该账号的全部文章、评论和点赞都会一起删除。'}
              建议先到"数据备份"导出一次。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(null)} disabled={busy}>
              取消
            </Button>
            <Button variant="destructive" onClick={doDelete} disabled={busy}>
              {busy ? '删除中…' : '确认删除'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-h-[80vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{preview?.title}</DialogTitle>
            <DialogDescription>
              {preview?.authorName}（{preview?.authorUsername}） ·{' '}
              {preview ? formatTime(preview.createdAt) : ''} · {preview?.category}
            </DialogDescription>
          </DialogHeader>
          <Markdown content={preview?.content ?? ''} className="text-sm leading-7" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}