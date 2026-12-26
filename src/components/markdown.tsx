import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import remarkBreaks from 'remark-breaks'
import remarkGfm from 'remark-gfm'

import { rehypeColorize } from '@/lib/rehype-colorize'
import { cn } from '@/lib/utils'

/**
 * 正文的 Markdown 渲染。安全策略：
 * - 不开 rehype-raw：正文里写的 HTML 标签一律按纯文本显示，不会有内联 HTML 注入。
 * - 图片语法 ![](…) 直接剔除：站里不做图片存储，放行外链图等于让学生绕过存储限制
 *   去贴别处的图，图片一失效就是一块空白，还拖慢加载。
 * - 链接统一 target=_blank + rel=noopener noreferrer；javascript: 这类协议
 *   由 rehype-sanitize 的默认协议白名单拦下。
 * - 颜色/高亮（==== 和 {红:}）由 rehypeColorize 处理，必须排在 sanitize 之后。
 */
const schema = {
  ...defaultSchema,
  tagNames: (defaultSchema.tagNames ?? []).filter((name) => name !== 'img'),
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), 'target', 'rel'],
  },
}

const components: Components = {
  a({ href, children }) {
    // 协议被白名单拦下后 href 会变成 undefined，这时当普通文字显示，
    // 不要留一个点了没反应的假链接
    if (!href) return <span>{children}</span>
    return (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    )
  },
  h2({ node, children }) {
    // 脚注区的小标题由 remark-gfm 生成，默认是英文 Footnotes。
    // 它的 id 会被 sanitize 剥掉，所以这里按文字判断。
    const first = node?.children?.[0]
    if (first?.type === 'text' && first.value.trim() === 'Footnotes') {
      return <h2>注释</h2>
    }
    return <h2>{children}</h2>
  },
}

/** 兼容旧内容：粘贴转换早期版本可能产出跨行的 {蓝:…}，
    渲染端认不出就会把花括号原样吐出来。这里按行拆开，再交给渲染。 */
function splitSpanMarkers(content: string) {
  return content.replace(
    /\{([^{}:\n]{1,6}):([^{}]{0,2000}?)\}/g,
    (whole, name: string, body: string) => {
      if (!body.includes('\n')) return whole
      return body
        .split('\n')
        .map((line) => (line.trim() ? `{${name}:${line}}` : line))
        .join('\n')
    },
  )
}

/**
 * 兼容旧内容：早期粘贴会写成 =={红:**文字**}==（加粗在标记里面）。
 * Markdown 先把 **文字** 解析成 <strong>，于是 =={红: 和 }== 被劈成两段文字，
 * 颜色语法认不出来，页面上就原样露出符号。这里把强调符号提到标记外面：
 *   {红:**字**}  → **{红:字}**
 *   ==**字**==   → **==字==**
 */
const COLOR_NAMES = '红|蓝|橙|黄|绿|紫|灰'
const EMPHASIS = '\\*\\*|~~|\\*'

function hoistEmphasisOutOfMarkers(content: string) {
  return content
    .replace(
      new RegExp(`[{｛]\\s*(${COLOR_NAMES})\\s*[:：]\\s*(${EMPHASIS})([^{}\\n]+?)\\2\\s*[}｝]`, 'g'),
      (_whole, name: string, mark: string, body: string) => `${mark}{${name}:${body}}${mark}`,
    )
    .replace(
      new RegExp(`([=＝]{2})\\s*(${EMPHASIS})([^\\n]+?)\\2\\s*([=＝]{2})`, 'g'),
      (_whole, open: string, mark: string, body: string, close: string) =>
        `${mark}${open}${body}${close}${mark}`,
    )
}

export function Markdown({ content, className }: { content: string; className?: string }) {
  return (
    <div className={cn('markdown-body', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkBreaks]}
        rehypePlugins={[[rehypeSanitize, schema], rehypeColorize]}
        components={components}
      >
        {hoistEmphasisOutOfMarkers(splitSpanMarkers(content))}
      </ReactMarkdown>
    </div>
  )
}
