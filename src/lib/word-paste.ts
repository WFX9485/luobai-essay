/**
 * 把剪贴板里的富文本（Word / WPS / 网页）转成本站的 Markdown。
 *
 * 只保留班级真正用得上的强调：加粗、斜体、删除线、红字、蓝字、黄色高亮。
 * 字体、字号、居中、首行缩进、行距一律丢弃 —— 那部分交给站点统一排版，
 * 硬留下来只会让页面歪七扭八。
 *
 * 颜色不是白名单硬匹配，而是按 RGB 判色相：Word 里同一个红色可能是
 * rgb(192,0,0)，也可能是 rgb(255,0,0) 或者 #C00000，写死色值一定漏。
 * 映射不到红/蓝的彩色一律降级成普通文字。
 */

interface Style {
  bold: boolean
  italic: boolean
  strike: boolean
  color: 'red' | 'blue' | null
  highlight: boolean
}

const EMPTY: Style = { bold: false, italic: false, strike: false, color: null, highlight: false }

const SKIP_TAGS = new Set(['STYLE', 'SCRIPT', 'HEAD', 'META', 'LINK', 'TITLE', 'XML', 'NOSCRIPT'])

/** 当段落用的容器；里面还套着别的块级元素时要继续往下拆 */
const BLOCK_CONTAINERS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'CENTER', 'BODY'])

interface Run {
  text: string
  style: Style
}

type Rgb = [number, number, number]

/** Word 有时写具名色（background:yellow），有时写 rgb()，两种都要认 */
const NAMED: Record<string, Rgb> = {
  yellow: [255, 255, 0],
  red: [255, 0, 0],
  blue: [0, 0, 255],
  black: [0, 0, 0],
  white: [255, 255, 255],
  green: [0, 128, 0],
  navy: [0, 0, 128],
  teal: [0, 128, 128],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
}

function parseColor(value: string): Rgb | null {
  const name = value.trim().toLowerCase()
  if (NAMED[name]) return NAMED[name]
  const rgb = value.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i)
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  const hex = value.match(/#([0-9a-f]{3,8})/i)
  if (!hex) return null
  const raw = hex[1]
  const full = raw.length <= 4 ? raw.slice(0, 3).split('').map((c) => c + c).join('') : raw.slice(0, 6)
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ]
}

function classifyText(rgb: Rgb): 'red' | 'blue' | null {
  const [r, g, b] = rgb
  // 按"哪个通道明显占优"判色相，而不是比色值：
  // Word 调色板里同一个红可能是 #C00000 也可能是 #FF0000，蓝可能是
  // #0070C0 也可能是深蓝 #1F4E79，写死色值一定漏。
  if (r >= 120 && r - Math.max(g, b) >= 40 && g <= 110 && b <= 110) return 'red'
  if (b >= 95 && b - Math.max(r, g) >= 40) return 'blue'
  return null
}

function isYellowHighlight(value: string): boolean {
  const rgb = parseColor(value)
  if (!rgb) return false
  const [r, g, b] = rgb
  // Word 的荧光笔黄、浅黄底、以及 #FFFF00 都落在这一档
  return r >= 190 && g >= 175 && b <= 165
}

function styleOf(el: HTMLElement, inherited: Style): Style {
  const tag = el.tagName.toUpperCase()
  const next: Style = { ...inherited }

  if (tag === 'B' || tag === 'STRONG') next.bold = true
  if (tag === 'I' || tag === 'EM') next.italic = true
  if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') next.strike = true
  if (tag === 'MARK') next.highlight = true

  const inline = el.getAttribute('style') ?? ''
  if (!inline) return next

  const weight = inline.match(/font-weight\s*:\s*([^;]+)/i)?.[1]
  if (weight && (/bold/i.test(weight) || Number(weight) >= 600)) next.bold = true

  const deco = inline.match(/text-decoration[^:]*:\s*([^;]+)/i)?.[1] ?? ''
  if (/line-through/i.test(deco)) next.strike = true

  const color = inline.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i)?.[1]
  if (color) next.color = classifyText(parseColor(color) ?? [0, 0, 0])

  const background = inline.match(/(?:^|;)\s*background(?:-color)?\s*:\s*([^;]+)/i)?.[1]
  if (background && isYellowHighlight(background)) next.highlight = true

  return next
}

/** 正文里的 * _ ` [ ] \ 单独出现会把排版搞乱，转义成字面量 */
function escapeText(text: string) {
  return text.replace(/([\\*_`[\]])/g, '\\$1')
}

function collect(node: Node, style: Style, out: Run[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    const value = (node.nodeValue ?? '').replace(/\u00a0/g, ' ')
    if (value) out.push({ text: value, style })
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return

  const el = node as HTMLElement
  const tag = el.tagName.toUpperCase()
  if (SKIP_TAGS.has(tag)) return
  if (tag === 'BR') {
    out.push({ text: '\n', style })
    return
  }
  // 表格、列表在块级阶段单独处理，这里只收行内文字
  if (tag === 'UL' || tag === 'OL' || tag === 'TABLE') return

  const next = styleOf(el, style)
  el.childNodes.forEach((child) => collect(child, next, out))
}

function sameStyle(a: Style, b: Style) {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.strike === b.strike &&
    a.color === b.color &&
    a.highlight === b.highlight
  )
}

/** 单行片段加标记。首尾空白留在标记外面，避免 ** 空格 加粗 空格 ** */
function wrapPiece(text: string, style: Style): string {
  const escaped = escapeText(text)
  const lead = escaped.match(/^\s*/)?.[0] ?? ''
  const tail = escaped.match(/\s*$/)?.[0] ?? ''
  const core = escaped.slice(lead.length, escaped.length - tail.length)
  if (!core) return escaped

  let wrapped = core
  // 顺序很重要：颜色和高亮必须包在最里层，加粗/斜体/删除线包在最外层。
  // 反过来写成 =={红:**文字**}== 时，Markdown 会先把 **文字** 解析成 <strong>，
  // 从中间把 =={红: 和 }== 劈成两段文字，站里的颜色语法就认不出来、整行原样显示。
  if (style.color === 'red') wrapped = `{红:${wrapped}}`
  if (style.color === 'blue') wrapped = `{蓝:${wrapped}}`
  if (style.highlight) wrapped = `==${wrapped}==`
  if (style.bold) wrapped = `**${wrapped}**`
  if (style.italic) wrapped = `*${wrapped}*`
  if (style.strike) wrapped = `~~${wrapped}~~`

  return `${lead}${wrapped}${tail}`
}

function renderRun(run: Run): string {
  // 一段同样的格式里可能夹着换行（Word 的软回车，或者颜色跨了两段），
  // 必须按行拆开分别包标记：{蓝:} 一旦跨行，渲染端两边都认不出来，
  // 页面上就会露出 {蓝:……} 的原样字符。
  return run.text
    .split('\n')
    .map((piece) => wrapPiece(piece, run.style))
    .join('\n')
}

/** 把一个元素里的行内内容渲染成 Markdown 片段 */
function inlineOf(el: Element, inherited: Style): string {
  const runs: Run[] = []
  el.childNodes.forEach((child) => collect(child, styleOf(el as HTMLElement, inherited), runs))

  // 相邻同样式的片段先合并，否则会出现 **甲****乙** 这种断开的加粗
  const merged: Run[] = []
  for (const run of runs) {
    const last = merged[merged.length - 1]
    if (last && sameStyle(last.style, run.style)) last.text += run.text
    else merged.push({ ...run })
  }
  return merged.map(renderRun).join('')
}

function tableToMarkdown(table: Element, inherited: Style): string[] {
  const rows = Array.from(table.querySelectorAll('tr'))
    .map((tr) =>
      Array.from(tr.children)
        .filter((cell) => /^(TD|TH)$/.test(cell.tagName.toUpperCase()))
        .map((cell) => inlineOf(cell, inherited).replace(/\s*\n\s*/g, ' ').trim()),
    )
    .filter((cells) => cells.length)

  if (!rows.length) return []
  const columns = rows[0].length
  // 列数对不齐就不硬凑表格，按行铺成文字更安全
  if (rows.some((cells) => cells.length !== columns)) {
    return ['', ...rows.map((cells) => cells.join('　')), '']
  }

  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  return ['', line(rows[0]), `|${' --- |'.repeat(columns)}`, ...rows.slice(1).map(line), '']
}

function walkBlocks(el: Element, inherited: Style, out: string[]) {
  for (const child of Array.from(el.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = (child.nodeValue ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
      if (text) out.push(escapeText(text))
      continue
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue

    const node = child as HTMLElement
    const tag = node.tagName.toUpperCase()
    if (SKIP_TAGS.has(tag)) continue

    if (/^H[1-6]$/.test(tag)) {
      const text = inlineOf(node, inherited).trim()
      if (text) out.push('', `${'#'.repeat(Math.min(Number(tag[1]) + 1, 6))} ${text}`, '')
      continue
    }

    if (tag === 'UL' || tag === 'OL') {
      const ordered = tag === 'OL'
      let index = 0
      Array.from(node.children).forEach((li) => {
        if (li.tagName.toUpperCase() !== 'LI') return
        const text = inlineOf(li, inherited).trim()
        if (!text) return
        index += 1
        out.push(`${ordered ? `${index}.` : '-'} ${text}`)
        // 二级列表缩进两格
        Array.from(li.children).forEach((sub) => {
          const subTag = sub.tagName.toUpperCase()
          if (subTag !== 'UL' && subTag !== 'OL') return
          Array.from(sub.children).forEach((item, subIndex) => {
            if (item.tagName.toUpperCase() !== 'LI') return
            const subText = inlineOf(item, inherited).trim()
            if (!subText) return
            out.push(`  ${subTag === 'OL' ? `${subIndex + 1}.` : '-'} ${subText}`)
          })
        })
      })
      out.push('')
      continue
    }

    if (tag === 'BLOCKQUOTE') {
      const inner: string[] = []
      walkBlocks(node, inherited, inner)
      const quoted = inner.join('\n').split('\n').filter((line) => line.trim())
      if (quoted.length) out.push('', ...quoted.map((line) => `> ${line}`), '')
      continue
    }

    if (tag === 'TABLE') {
      out.push(...tableToMarkdown(node, inherited))
      continue
    }

    if (tag === 'PRE') {
      const code = node.textContent?.replace(/\u00a0/g, ' ') ?? ''
      if (code.trim()) out.push('', '```', code.replace(/\n+$/, ''), '```', '')
      continue
    }

    if (tag === 'BR') {
      out.push('')
      continue
    }

    // 段落、div 之类的普通容器：整段取行内内容
    if (BLOCK_CONTAINERS.has(tag)) {
      // div 里再套 p 的情况（有些编辑器这么输出）要往下走，
      // 否则几段会被拼成一大段
      const nested = Array.from(node.children).some((child) => {
        const childTag = child.tagName.toUpperCase()
        return BLOCK_CONTAINERS.has(childTag) || /^(UL|OL|TABLE|BLOCKQUOTE|PRE|H[1-6])$/.test(childTag)
      })
      if (nested) {
        walkBlocks(node, inherited, out)
        continue
      }
      const text = inlineOf(node, inherited).trim()
      if (text) out.push(text, '')
      continue
    }

    // 剩下的行内元素（span/font/a/…）当段落处理
    const text = inlineOf(node, inherited).trim()
    if (text) out.push(text, '')
  }
}

export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const out: string[] = []
  walkBlocks(doc.body, EMPTY, out)
  return out
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
