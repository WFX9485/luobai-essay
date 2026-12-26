# 落白书屋

班级作文分享与写作素材积累的小论坛。两个板块：「作文分享」写文章，「素材积累」攒好句子和事例。

- 访问地址、域名、密钥都不写进这份文档，由站长单独保管
- 面向对象：班级内部使用，注册需要邀请码

## 功能

**阅读**
- 首页：最新发布、本周热门、活跃写手
- 板块页 `/board/essay`、`/board/material`：分类筛选、关键词搜索、最新/最热排序
- 文章页 `/post/:id`：正文、附件卡片、点赞、评论

**发布**
- 正文支持 Markdown（加粗、斜体、标题、列表、引用、表格、代码、链接）
- 从 Word / WPS 直接粘贴：自动保留加粗、斜体、下划线删除线、红字、蓝字、黄色高亮、有序/无序列表、表格，粘贴后自动切到「预览」
- 颜色只保留红、蓝两种，高亮只有黄色一种——只做班级里真正常用的那几档，不做配置开关

**账号**
- 注册（班级邀请码校验，服务端比对）、登录、退出、个人主页与资料编辑
- 学生账号不设密码，输用户名即可登录（班级内部使用，防的是陌生人不是同学）；真正的门禁是注册时的邀请码
- 角色：学生 / 老师（老师可删除任意内容）
- 管理后台是独立的：单独的管理员密码、每次请求都校验、不保存登录状态

**后台** `/admin`
- 管理员密码单独校验，不保存登录状态，刷新页面即退出
- 数据总览：账号数、文章数、近 7 天新增、评论数、点赞数、附件占用
- 文章管理：搜索、删除（连带评论、点赞、附件）
- 账号管理：查看每人文章/评论/附件占用、清空某人附件、删除账号（连带其全部内容）
- 数据备份：一键导出 zip（文章、评论、账号为 JSON，附件不入包，只给文件名清单）

**附件**
- 支持 doc / docx / ppt / pptx / jpg / jpeg / png / webp
- 单文件 5 MB、一篇文章最多 3 个、每人合计 20 MB、每人每天最多 10 个、全站上限 900 MB
- 扩展名 + MIME + 文件头魔数三重校验，改后缀的假文件会被拒绝
- 图片在页内可直接查看，Office 文件强制下载，下载地址统一走 `/api/file/:id`

## 技术栈

| 层 | 选型 |
| --- | --- |
| 框架 | TanStack Start 1.x + React 19 + TypeScript |
| 样式 | Tailwind CSS 4 + shadcn/ui |
| 运行时 | Cloudflare Workers（`nodejs_compat`） |
| 数据库 | Cloudflare D1（SQLite）+ Drizzle ORM |
| 附件存储 | Cloudflare KV |
| 构建 | Vite 8 + `@cloudflare/vite-plugin` 1.x |

## 数据放在哪

| 内容 | 位置 |
| --- | --- |
| 账号、文章正文、评论、点赞 | D1 表 `users` / `posts` / `comments` / `likes` |
| 附件元数据（文件名、大小、归属、kv_key） | D1 表 `attachments`，一行一个文件 |
| 附件文件本体 | KV namespace `ATTACHMENTS`，key 形如 `att/<uuid>.docx` |

前端只拿到 `/api/file/<id>`，看不到 KV 的 key；删文章、删账号会同时删掉 KV 里的文件和 D1 里的行；上传后 24 小时内没有发布出去的附件会被自动清理。

## 关键文件

```
migrations/0001_init.sql          建表：users / posts / comments / likes
migrations/0002_attachments.sql   建表：attachments
db/schema.ts                      Drizzle 表定义
db/index.ts                       drizzle(env.DB) 实例

src/lib/forum.functions.ts        读快照、注册、发帖、评论、点赞、删除
src/lib/admin.functions.ts        后台全部服务端逻辑（含备份 zip）
src/lib/attachments.ts            限额常量、允许的类型、格式化工具
src/lib/attachments.server.ts     KV 读写、魔数校验、配额、孤儿清理
src/lib/forum-store.tsx           前端状态与动作封装
src/lib/word-paste.ts             Word / WPS 粘贴内容转 Markdown
src/lib/rehype-colorize.ts        红蓝色与高亮的渲染插件

src/routes/__root.tsx             全站 head（标题、描述、图标）
src/routes/api/upload.ts          POST 上传接口
src/routes/api/file/$id.ts        GET 下载 / DELETE 删除
src/routes/admin.tsx              后台页面

public/favicon.ico                站点图标（16–256 多尺寸）
public/apple-touch-icon.png       iOS 添加到主屏用的图标
scripts/make-favicon.ps1          重新生成上面两个图标
```

## 本地开发

```bash
npm install --registry=https://registry.npmjs.org
npx wrangler d1 migrations apply DB --local    # 首次或新增迁移后建表
npm run dev                                     # http://localhost:3000
```

本地配置写在 `.dev.vars`（已被 `.gitignore` 忽略，不会进仓库）：

```
ADMIN_PASSWORD=你的后台密码
CLASS_INVITE_CODE=班级邀请码
```

本地数据存在 `.wrangler/` 下的 sqlite 里，和线上库完全隔离。

常用命令：

```bash
npm run typecheck        # tsc --noEmit
npm run lint             # eslint
npm run test             # vitest run
npm run build            # 生产构建
```

## 部署

按顺序执行，顺序反了会出问题：

```bash
# 1. 先给线上库加表（只补没跑过的迁移，不动已有数据）
npx wrangler d1 migrations apply DB --remote

# 2. 首次部署或轮换密钥时设置 Secret（值按提示输入）
npx wrangler secret put CLASS_INVITE_CODE
npx wrangler secret put ADMIN_PASSWORD

# 3. 构建并发布
npm run deploy
```

为什么要先部署、再设邀请码 Secret：邀请码以前是写在 `wrangler.jsonc` 的 `vars` 里发布上去的，Cloudflare 不允许同名 Secret 和变量并存，所以要先 `npm run deploy` 把旧变量解绑，再执行 `secret put`。中间那几十秒里新用户注册会提示「站点还没配置班级邀请码」，注册完 Secret 立即恢复。

发布后自查（把 `<你的域名>` 换成实际域名，别写进这份文档）：

```bash
curl -s https://<你的域名>/ | grep '<title>'                    # 首页能正常返回
curl -sI https://<你的域名>/favicon.ico                         # 图标 200
curl -s -o /dev/null -w '%{http_code}' https://<你的域名>/post/1  # 文章页 200
```

## 环境变量与密钥

| 名称 | 本地 | 线上 | 用途 |
| --- | --- | --- | --- |
| `ADMIN_PASSWORD` | `.dev.vars` | Secret | 后台登录密码，服务端逐次校验 |
| `CLASS_INVITE_CODE` | `.dev.vars` | Secret | 注册时的班级邀请码，代码里不再写死默认值 |

两个值都不进仓库。没配置时后台登录一律拒绝、注册直接报「站点还没配置班级邀请码」，不会退化成无密码可用。

## 域名

- 域名在阿里云购买，NS 指向 Cloudflare（具体域名与两个 NS 主机名不在文档里记录，站长自行保管）
- 在 Cloudflare Workers 后台绑定为自定义域名，DNS 记录由 Cloudflare 自动生成
- 国内可直连；`*.workers.dev` 默认域名在国内多数网络下打不开，对外只发自定义域名

## 备份与恢复

- 站内：后台「数据备份」导出 zip（不含附件文件本体）
- 命令行：`npx wrangler d1 export DB --remote --output=backup.sql`
- 更换数据库或误删后：用 `wrangler d1 execute --file=backup.sql` 导回

## 已知事项

- `src/lib/forum-store.tsx` 的 `react-hooks/set-state-in-effect` 是改动前就存在的 lint 报错，功能不受影响
- 部署在 Cloudflare 上时，静态资源层不会把 `.html` 文件当静态文件直接提供（请求会落到 Worker）。`src/worker.ts` 因此在入口按路径直接应答个别需要原样访问的固定文件，其它请求原样交给框架处理
