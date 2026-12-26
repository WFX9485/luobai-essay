/**
 * 自定义行内语法（Markdown 本身没有颜色，这里是额外加的）：
 *   ==文字==   荧光笔高亮
 *   {红:文字}  上色，颜色名只能是下面白名单里的词
 *
 * 这个插件故意排在 rehype-sanitize 之后运行：
 * sanitize 先把用户输入里所有真实 HTML 元素清干净，我们只对纯文本节点做替换，
 * 生成的 <mark>/<span> 是自己造的、class 来自白名单，
 * 所以学生写任何东西都拼不出任意样式，也不会产生注入面。
 */

interface Node {
  type: string
  value?: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
}

const COLOR_CLASS: Record<string, string> = {
  红: 'c-red',
  red: 'c-red',
  橙: 'c-orange',
  orange: 'c-orange',
  黄: 'c-yellow',
  yellow: 'c-yellow',
  绿: 'c-green',
  green: 'c-green',
  蓝: 'c-blue',
  blue: 'c-blue',
  紫: 'c-purple',
  purple: 'c-purple',
  灰: 'c-gray',
  gray: 'c-gray',
}

/**
 * 半角、全角都认：中文输入法开着全角时，学生会打出 ＝＝｛红：文字｝ 这种，
 * 只匹配半角的话整段会原样显示，看起来就像功能坏了。
 */
const PATTERN =
  /[=＝]{2}([^=＝\n]+)[=＝]{2}|[{｛]\s*([^:：{}｛｝\n]{1,6}?)\s*[:：]\s*([^{}｛｝\n]+?)\s*[}｝]/g

/** 快速判断一段文字里有没有可能需要处理，没有就整段跳过 */
const MAYBE = /[=＝]{2}|[{｛]/

/** 代码块里的 = 和 { 是正文，不能被当成语法 */
const SKIP = new Set(['code', 'pre'])

function text(value: string): Node {
  return { type: 'text', value }
}

function element(tagName: string, className: string | null, value: string): Node {
  return {
    type: 'element',
    tagName,
    properties: className ? { className: [className] } : {},
    // 递归再拆一层，这样 =={红:高亮里上色}==、**==加粗又高亮==** 都能叠加
    children: split(value),
  }
}

function split(value: string): Node[] {
  const out: Node[] = []
  let last = 0
  for (const match of value.matchAll(PATTERN)) {
    const start = match.index ?? 0
    if (start > last) out.push(text(value.slice(last, start)))

    if (match[1] !== undefined) {
      out.push(element('mark', null, match[1]))
    } else {
      const className = COLOR_CLASS[match[2].trim()]
      // 颜色名写错了就原样显示，不吞掉学生的字
      out.push(className ? element('span', className, match[3]) : text(match[0]))
    }
    last = start + match[0].length
  }
  if (last < value.length) out.push(text(value.slice(last)))
  return out
}

function walk(node: Node) {
  if (!node.children || (node.tagName && SKIP.has(node.tagName))) return
  const next: Node[] = []
  for (const child of node.children) {
    if (child.type === 'text' && child.value) {
      next.push(...(MAYBE.test(child.value) ? split(child.value) : [child]))
    } else {
      walk(child)
      next.push(child)
    }
  }
  node.children = next
}

export function rehypeColorize() {
  return (tree: Node) => {
    walk(tree)
  }
}
