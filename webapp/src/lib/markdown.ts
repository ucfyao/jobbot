/** Whether Markdown says anything once comments and headings are left out (the server's has_text). */
export const saysSomething = (markdown: string) =>
  markdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .split('\n')
    .some((line) => line.trim() && !line.trimStart().startsWith('#'))
