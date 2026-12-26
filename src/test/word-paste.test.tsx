import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { Markdown } from '@/components/markdown'
import { htmlToMarkdown } from '@/lib/word-paste'

/** Word 里「加粗 + 红字 + 黄色高亮」粘过来，剪贴板 HTML 长这样 */
const WORD_HTML = `<html><body>
<p class=MsoNormal><b><span style='color:#EE0000;background:yellow'>我们是在重复别人定义的成功，还是有勇气选择自己认可的人生？</span></b></p>
<p class=MsoNormal><span style='color:#EE0000;background:yellow;font-weight:bold'>走出去可以是选择，走回来同样可以是选择。</span></p>
<p class=MsoNormal><span style='background:yellow;font-weight:bold'>只有高亮加粗的一行</span></p>
<p class=MsoNormal><span style='color:#FF0000'>只有红字的一行</span></p>
<p class=MsoNormal><span style='color:#EE0000;background:yellow;text-decoration:line-through'>红字高亮带删除线</span></p>
</body></html>`

const render = (markdown: string) => renderToStaticMarkup(<Markdown content={markdown} />)

describe('Word 粘贴到渲染的完整链路', () => {
  it('加粗要包在颜色和高亮外面，不能夹在标记里', () => {
    const md = htmlToMarkdown(WORD_HTML)
    expect(md).toContain('**=={红:我们是在重复别人定义的成功，还是有勇气选择自己认可的人生？}==**')
    expect(md).toContain('**=={红:走出去可以是选择，走回来同样可以是选择。}==**')
    expect(md).not.toContain('{红:**')
    expect(md).not.toContain('==**只有')
  })

  it('渲染出来是加粗 + 黄底 + 红字，且不漏符号', () => {
    const out = render(htmlToMarkdown(WORD_HTML))
    expect(out).toContain('<strong><mark><span class="c-red">')
    expect(out).not.toContain('==')
    expect(out).not.toContain('{红')
  })

  it('加粗 + 高亮（没有颜色）也不能漏符号', () => {
    const out = render('**==只有高亮加粗的一行==**')
    expect(out).toContain('<strong><mark>')
    expect(out).not.toContain('==')
  })

  it('旧写法（强调写在标记里面）也能正常渲染', () => {
    const out = render(
      '=={红:**我们是在重复别人定义的成功，还是有勇气选择自己认可的人生？**}==\n\n=={红:**走出去可以是选择，走回来同样可以是选择。**}==',
    )
    expect(out).toContain('<span class="c-red">')
    expect(out).toContain('<mark>')
    expect(out).toContain('<strong>')
    expect(out).not.toContain('==')
    expect(out).not.toContain('{红')
  })

  it('斜体、删除线夹在标记里也能救回来', () => {
    expect(render('{红:*斜体*}')).toContain('c-red')
    expect(render('=={红:~~删除~~}==')).toContain('c-red')
  })
})
