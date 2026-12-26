import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Markdown } from '@/components/markdown'
import { excerpt, stripMarkdown } from '@/lib/forum-store'

/**
 * 站内自定义语法的回归测试：==高亮== 、{红:文字} 、以及两者叠起来的
 * =={红:文字}==（Word 里「红字 + 黄色高亮」粘进来就是这个形状）。
 * 中文输入法开全角时会打成 ＝＝｛红：文字｝，也必须认。
 */
const html = (content: string) => renderToStaticMarkup(<Markdown content={content} />)

const BOTH: Array<[string, string]> = [
  ['半角', '=={红:我们是在重复别人定义的成功，还是有勇气选择自己认可的人生？ }=='],
  ['全角等号', '＝＝{红:我们是在重复别人定义的成功}＝＝'],
  ['全角括号冒号', '＝＝｛红：我们是在重复别人定义的成功｝＝＝'],
  ['全角混半角', '==｛红：我们是在重复别人定义的成功｝=='],
]

describe('红字与高亮', () => {
  it.each(BOTH)('%s：高亮套红字要同时生效', (_name, source) => {
    const out = html(source)
    expect(out).toContain('<mark>')
    expect(out).toContain('c-red')
    // 语法符号不能漏到页面上
    expect(out).not.toContain('==')
    expect(out).not.toContain('红:')
    expect(out).not.toContain('红：')
  })

  it('单独的颜色和单独的高亮', () => {
    expect(html('{红:红字}')).toContain('c-red')
    expect(html('{蓝:蓝字}')).toContain('c-blue')
    expect(html('==高亮==')).toContain('<mark>')
  })

  it('颜色名写错时原样显示，不吞字', () => {
    const out = html('{紫红:内容}')
    expect(out).toContain('紫红')
    expect(out).toContain('内容')
  })

  it('代码里的语法保持原样', () => {
    expect(html('`=={红:x}==`')).not.toContain('c-red')
  })

  it('列表摘要里不露出语法符号', () => {
    const source = '=={红:引文一}==\n\n＝＝｛红：引文二｝＝＝'
    const text = stripMarkdown(source)
    expect(text).toContain('引文一')
    expect(text).toContain('引文二')
    expect(text).not.toContain('==')
    expect(text).not.toContain('红')
    expect(excerpt(source)).not.toContain('{')
  })
})
