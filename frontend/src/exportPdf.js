// Export the rendered explainer to PDF via the browser's print-to-PDF,
// using a dedicated print window with clean, book-like typography.

const PRINT_STYLES = `
  @page { margin: 22mm 18mm; }
  * { box-sizing: border-box; }
  body {
    font-family: Georgia, 'Times New Roman', serif;
    color: #1d1c18;
    line-height: 1.65;
    font-size: 12.5pt;
    max-width: 46em;
    margin: 0 auto;
  }
  h1 { font-size: 24pt; line-height: 1.2; margin: 0 0 .4em; }
  h2 { font-size: 16pt; margin: 1.6em 0 .5em; padding-bottom: .2em;
       border-bottom: 1px solid #d8d3c6; }
  h3 { font-size: 13.5pt; margin: 1.3em 0 .4em; }
  p, li { orphans: 3; widows: 3; }
  blockquote { margin: 1em 0; padding: .1em 1em; border-left: 3px solid #1a7f64;
               color: #4d4a42; font-style: italic; }
  code { font-family: 'SF Mono', Menlo, monospace; font-size: .85em;
         background: #f2efe8; padding: .1em .35em; border-radius: 3px; }
  pre { background: #f2efe8; padding: 1em; border-radius: 6px; overflow-x: auto; }
  pre code { background: none; padding: 0; }
  table { border-collapse: collapse; width: 100%; margin: 1em 0; font-size: 11pt; }
  th, td { border: 1px solid #d8d3c6; padding: .45em .7em; text-align: left; }
  th { background: #f5f2ea; }
  a { color: #1a7f64; }
  h1, h2, h3 { page-break-after: avoid; }
  table, pre, blockquote, figure { page-break-inside: avoid; }
  figure { margin: 1.2em 0; }
  svg { max-width: 100%; height: auto; }
  .pp-footer { margin-top: 3em; padding-top: 1em; border-top: 1px solid #d8d3c6;
               font-size: 9.5pt; color: #8a857a; }
`

export function exportToPdf(contentHtml, title) {
  const win = window.open('', '_blank', 'width=900,height=1100')
  if (!win) {
    alert('Please allow pop-ups to export the PDF.')
    return
  }
  win.document.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${(title || 'PlainPaper explainer').replace(/</g, '&lt;')}</title>
    <style>${PRINT_STYLES}</style>
  </head>
  <body>
    ${contentHtml}
    <div class="pp-footer">Generated with PlainPaper — research papers in plain English.</div>
  </body>
</html>`)
  win.document.close()
  win.focus()
  // Give the new window a beat to lay out before opening the print dialog.
  setTimeout(() => win.print(), 350)
}
