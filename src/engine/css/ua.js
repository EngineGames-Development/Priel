// Browser-eigenes Stylesheet.
export default `
html, body, address, article, aside, blockquote, center, dd, details, dialog, dir, div, dl, dt, fieldset, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hgroup, hr, legend, main, menu, nav, ol, optgroup, p, pre, search, section, summary, ul, listing, xmp { display: block }
head, link, meta, script, style, title, template, base, noscript, datalist, param, source, track, area, dialog:not([open]), [hidden], object, audio, option, optgroup { display: none }
body { margin: 8px }
p, dl, blockquote, figure, ul, ol, menu, dir, pre { margin-top: 1em; margin-bottom: 1em }
blockquote, figure { margin-left: 40px; margin-right: 40px }
h1 { font-size: 2em; margin: .67em 0 } h2 { font-size: 1.5em; margin: .83em 0 } h3 { font-size: 1.17em; margin: 1em 0 }
h4 { margin: 1.33em 0 } h5 { font-size: .83em; margin: 1.67em 0 } h6 { font-size: .67em; margin: 2.33em 0 }
h1, h2, h3, h4, h5, h6, b, strong, th { font-weight: bold }
i, em, cite, var, dfn, address { font-style: italic }
ul, ol, menu, dir { padding-left: 40px } ul, menu, dir { list-style-type: disc } ol { list-style-type: decimal }
ul ul, ol ul { list-style-type: circle; margin-top: 0; margin-bottom: 0 } ul ol, ol ol { margin-top: 0; margin-bottom: 0 }
ul ul ul { list-style-type: square }
li { display: list-item } dd { margin-left: 40px } summary { display: list-item; list-style-type: disc; cursor: pointer }
details:not([open]) > :not(summary) { display: none }
code, kbd, samp, tt, pre, listing, xmp { font-family: monospace; font-size: .8125em }
pre code, pre kbd, pre samp, pre tt { font-size: 1em }
pre, listing, xmp { white-space: pre } nobr { white-space: nowrap } textarea { white-space: pre-wrap }
small { font-size: smaller } big { font-size: larger } sub, sup { font-size: smaller; line-height: 1 } sub { vertical-align: sub } sup { vertical-align: super }
u, ins, a:link { text-decoration-line: underline } s, strike, del { text-decoration-line: line-through }
abbr[title] { text-decoration-line: underline } mark { background-color: #ff0; color: #000 }
a:link { color: #0000ee; cursor: pointer }
center { text-align: -webkit-center }
hr { border: 1px inset #808080; margin: .5em auto; height: 0; box-sizing: content-box }
table { display: table; border-spacing: 2px; box-sizing: border-box; text-indent: 0 }
tr { display: table-row; vertical-align: inherit } td, th { display: table-cell; padding: 1px; vertical-align: inherit }
thead { display: table-header-group; vertical-align: middle } tbody { display: table-row-group; vertical-align: middle } tfoot { display: table-footer-group; vertical-align: middle }
caption { display: table-caption; text-align: center } col { display: table-column } colgroup { display: table-column-group }
th { text-align: center }
img, svg, video, canvas, iframe { display: inline-block } iframe { border: 2px inset #c0c0c0 } slot { display: contents }
fieldset { border: 2px groove #c0c0c0; margin: 0 2px; padding: .35em .75em .625em }
input, button, select, textarea { display: inline-block; font-family: system-ui; font-size: 13.333px; font-weight: 400; font-style: normal; line-height: normal; letter-spacing: 0; text-transform: none; text-align: left; color: #111; margin: 0; box-sizing: border-box; cursor: text }
input, textarea, select { background-color: #fff; border: 1px solid #8a8a94; border-radius: 3px; padding: 2px 4px }
button, input[type=button], input[type=submit], input[type=reset] { background-color: #efeff2; border: 1px solid #8a8a94; border-radius: 3px; padding: 2px 8px; text-align: center; cursor: pointer }
select { cursor: pointer; padding-right: 20px }
input[type=hidden] { display: none } input[type=checkbox], input[type=radio] { width: 13px; height: 13px; margin: 3px 3px 3px 4px; padding: 0; cursor: pointer }
input[type=radio] { border-radius: 50% }
input:disabled, button:disabled, select:disabled, textarea:disabled { color: #808080; cursor: default }
label { cursor: default }
input:focus, textarea:focus, select:focus, button:focus { outline: 2px solid #5b3dff }
`;
