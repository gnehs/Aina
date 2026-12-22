/**
 * What spreadsheet programs put on the clipboard as `text/html`, for verify-sheet-paste.ts. Written by
 * hand after each program's format (its style sheet, namespaces, attributes and habits), not exported
 * from the real programs. All of them hold the same sheet, so one expectation fits all:
 *
 *        A              B          C           D
 *   1    京都行程 2027 (merged A1:C1, centered, bold, light blue)
 *   2    項目           金額       日期        訂位
 *   3    機票           18,000     2027/1/3    北川 (merged D3:D4)
 *   4    住宿⏎兩晚      24,000     2027/1/4
 *   5    電話           0225463000 (text)      50%
 *   6    合計           42,000 (red, bold, underlined)      不含市區的公車和地鐵 (runs over D6)
 */

export type Sample = {
  readonly app: string
  readonly html: string
  readonly text: string
}

const text = [
  '京都行程 2027\t\t\t',
  '項目\t金額\t日期\t訂位',
  '機票\t18,000\t2027/1/3\t北川',
  '"住宿\n兩晚"\t24,000\t2027/1/4\t',
  '電話\t0225463000\t50%\t',
  '合計\t42,000\t不含市區的公車和地鐵\t',
].join('\r\n')

/** `styles` as Excel writes it: one comment, a rule per number format and look, lines broken anywhere. */
const excel = (o: { generator: string; link: string; font: string; eol: string; date: string }) =>
  `<html xmlns:v="urn:schemas-microsoft-com:vml"
xmlns:o="urn:schemas-microsoft-com:office:office"
xmlns:x="urn:schemas-microsoft-com:office:excel"
xmlns="http://www.w3.org/TR/REC-html40">

<head>
<meta http-equiv=Content-Type content="text/html; charset=utf-8">
<meta name=ProgId content=Excel.Sheet>
<meta name=Generator content="${o.generator}">
<link id=Main-File rel=Main-File
href="${o.link}clip.htm">
<link rel=File-List
href="${o.link}clip_filelist.xml">
<style>
<!--table
	{mso-displayed-decimal-separator:"\\.";
	mso-displayed-thousand-separator:"\\,";}
@page
	{margin:.75in .7in .75in .7in;
	mso-header-margin:.3in;
	mso-footer-margin:.3in;}
tr
	{mso-height-source:auto;
	mso-ruby-visibility:none;}
col
	{mso-width-source:auto;
	mso-ruby-visibility:none;}
br
	{mso-data-placement:same-cell;}
td
	{padding-top:1px;
	padding-right:1px;
	padding-left:1px;
	mso-ignore:padding;
	color:black;
	font-size:12.0pt;
	font-weight:400;
	font-style:normal;
	text-decoration:none;
	font-family:${o.font};
	mso-generic-font-family:auto;
	mso-font-charset:136;
	mso-number-format:General;
	text-align:general;
	vertical-align:middle;
	border:none;
	mso-background-source:auto;
	mso-pattern:auto;
	mso-protection:locked visible;
	white-space:nowrap;
	mso-rotate:0;}
.xl65
	{font-weight:700;
	text-align:center;
	background:#CFE2F3;
	mso-pattern:black none;}
.xl66
	{font-weight:700;
	border:.5pt solid windowtext;}
.xl67
	{mso-number-format:"\\#\\,\\#\\#0";}
.xl68
	{mso-number-format:"${o.date}";}
.xl69
	{white-space:normal;}
.xl70
	{mso-number-format:"\\@";}
.xl71
	{mso-number-format:0%;}
.xl72
	{color:red;
	font-weight:700;
	text-decoration:underline;
	text-underline-style:single;
	mso-number-format:"\\#\\,\\#\\#0";}
.xl73
	{text-align:center;}
ruby
	{ruby-align:left;}
rt
	{color:windowtext;
	font-size:9.0pt;
	mso-char-type:none;
	display:none;}
-->
</style>
</head>

<body link="#0563C1" vlink="#954F72">

<table border=0 cellpadding=0 cellspacing=0 width=348 style='border-collapse:
 collapse;width:261pt'>
<!--StartFragment-->
 <col width=87 span=4 style='width:65pt'>
 <tr height=22 style='height:16.5pt'>
  <td colspan=3 height=22 class=xl65 width=261 style='height:16.5pt;width:195pt'>京都行程
  2027</td>
  <td width=87 style='width:65pt'></td>
 </tr>
 <tr height=22 style='height:16.5pt'>
  <td height=22 class=xl66 style='height:16.5pt'>項目</td>
  <td class=xl66 style='border-left:none'>金額</td>
  <td class=xl66 style='border-left:none'>日期</td>
  <td class=xl66 style='border-left:none'>訂位</td>
 </tr>
 <tr height=22 style='height:16.5pt'>
  <td height=22 style='height:16.5pt'>機票</td>
  <td class=xl67 align=right>18,000</td>
  <td class=xl68 align=right>2027/1/3</td>
  <td rowspan=2 class=xl73>北川</td>
 </tr>
 <tr height=44 style='height:33.0pt'>
  <td height=44 class=xl69 width=87 style='height:33.0pt;width:65pt'>住宿<br>
    兩晚</td>
  <td class=xl67 align=right>24,000</td>
  <td class=xl68 align=right>2027/1/4</td>
 </tr>
 <tr height=22 style='height:16.5pt'>
  <td height=22 style='height:16.5pt'>電話</td>
  <td class=xl70>0225463000</td>
  <td class=xl71 align=right>50%</td>
  <td></td>
 </tr>
 <tr height=22 style='height:16.5pt'>
  <td height=22 style='height:16.5pt'>合計</td>
  <td class=xl72 align=right>42,000</td>
  <td colspan=2 style='mso-ignore:colspan'>不含市區的公車和地鐵</td>
 </tr>
 <![if supportMisalignedColumns]>
 <tr height=0 style='display:none'>
  <td width=87 style='width:65pt'></td>
  <td width=87 style='width:65pt'></td>
  <td width=87 style='width:65pt'></td>
  <td width=87 style='width:65pt'></td>
 </tr>
 <![endif]>
<!--EndFragment-->
</table>

</body>

</html>
`.replace(/\n/g, o.eol)

export const samples: readonly Sample[] = [
  {
    app: 'Excel（Windows）',
    html: excel({
      generator: 'Microsoft Excel 15',
      link: 'file:///C:/Users/ANN/AppData/Local/Temp/msohtmlclip1/01/',
      font: '新細明體, serif',
      eol: '\r\n',
      date: 'Short Date',
    }),
    text,
  },
  {
    app: 'Excel（Mac）',
    html: excel({
      generator: 'Microsoft Excel 16',
      link: 'file:////Users/ann/Library/Group%20Containers/UBF8T346G9.Office/TemporaryItems/msohtmlclip/',
      font: '"Aptos Narrow", sans-serif',
      eol: '\n',
      date: 'yyyy\\/m\\/d',
    })
      // Text because it was typed after an apostrophe, not by its format.
      .replace('<td class=xl70>', '<td>'),
    text,
  },
  {
    app: 'Google 試算表',
    html: `<meta charset='utf-8'><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}br {mso-data-placement:same-cell;}--></style><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" style="table-layout:fixed;font-size:10pt;font-family:Arial;width:0px;border-collapse:collapse;border:none" data-sheets-root="1" data-sheets-baot="1"><colgroup><col width="100"/><col width="100"/><col width="100"/><col width="100"/></colgroup><tbody><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;background-color:#cfe2f3;font-weight:bold;text-align:center;" rowspan="1" colspan="3" data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;京都行程 2027&quot;}">京都行程 2027</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;"></td></tr><tr style="height:21px;"><td style="border-top:1px solid #000000;border-right:1px solid #000000;border-bottom:1px solid #000000;border-left:1px solid #000000;overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;font-weight:bold;">項目</td><td style="border-top:1px solid #000000;border-right:1px solid #000000;border-bottom:1px solid #000000;overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;font-weight:bold;">金額</td><td style="border-top:1px solid #000000;border-right:1px solid #000000;border-bottom:1px solid #000000;overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;font-weight:bold;">日期</td><td style="border-top:1px solid #000000;border-right:1px solid #000000;border-bottom:1px solid #000000;overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;font-weight:bold;">訂位</td></tr><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;">機票</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:18000}" data-sheets-numberformat="{&quot;1&quot;:2,&quot;2&quot;:&quot;#,##0&quot;,&quot;3&quot;:1}">18,000</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:46390}" data-sheets-numberformat="{&quot;1&quot;:5,&quot;2&quot;:&quot;yyyy/m/d&quot;,&quot;3&quot;:1}">2027/1/3</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:middle;text-align:center;" rowspan="2" colspan="1">北川</td></tr><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;wrap-strategy:4;white-space:normal;word-wrap:break-word;">住宿<br/>兩晚</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:24000}" data-sheets-numberformat="{&quot;1&quot;:2,&quot;2&quot;:&quot;#,##0&quot;,&quot;3&quot;:1}">24,000</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:46391}" data-sheets-numberformat="{&quot;1&quot;:5,&quot;2&quot;:&quot;yyyy/m/d&quot;,&quot;3&quot;:1}">2027/1/4</td></tr><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;">電話</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;" data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;0225463000&quot;,&quot;6&quot;:1}" data-sheets-numberformat="{&quot;1&quot;:1}">0225463000</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:0.5}" data-sheets-numberformat="{&quot;1&quot;:3,&quot;2&quot;:&quot;0%&quot;,&quot;3&quot;:1}">50%</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;"></td></tr><tr style="height:21px;"><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;">合計</td><td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;color:#ff0000;font-weight:bold;text-decoration:underline;text-align:right;" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:42000}" data-sheets-numberformat="{&quot;1&quot;:2,&quot;2&quot;:&quot;#,##0&quot;,&quot;3&quot;:1}" data-sheets-formula="=SUM(R[-3]C[0]:R[-2]C[0])">42,000</td><td style="overflow:visible;padding:2px 0px 2px 0px;vertical-align:bottom;" data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;不含市區的公車和地鐵&quot;}"><div style="position:relative;width:200px;"><div style="float:left;">不含市區的公車和地鐵</div></div></td><td></td></tr></tbody></table>`,
    text,
  },
  {
    app: 'LibreOffice',
    html: `<!DOCTYPE html>

<html>
<head>
	
	<meta http-equiv="content-type" content="text/html; charset=utf-8"/>
	<title></title>
	<meta name="generator" content="LibreOffice 25.8.3.2 (Linux)"/>
	<style type="text/css">
		body,div,table,thead,tbody,tfoot,tr,th,td,p { font-family:"Liberation Sans"; font-size:x-small }
		a.comment-indicator:hover + comment { background:#ffd; position:absolute; display:block; border:1px solid black; padding:0.5em;  } 
		a.comment-indicator { background:red; display:inline-block; border:1px solid black; width:0.5em; height:0.5em;  } 
		comment { display:none;  } 
	</style>
	
</head>

<body>
<table cellspacing="0" border="0">
	<colgroup span="4" width="85"></colgroup>
	<tr>
		<td colspan=3 height="17" align="center" valign=middle bgcolor="#CFE2F3"><b><font face="Noto Sans CJK TC">京都行程 2027</font></b></td>
		<td align="left" valign=bottom><br></td>
	</tr>
	<tr>
		<td style="border-top: 1px solid #000000; border-bottom: 1px solid #000000; border-left: 1px solid #000000; border-right: 1px solid #000000" height="17" align="left" valign=bottom><b><font face="Noto Sans CJK TC">項目</font></b></td>
		<td style="border-top: 1px solid #000000; border-bottom: 1px solid #000000; border-left: 1px solid #000000; border-right: 1px solid #000000" align="left" valign=bottom><b><font face="Noto Sans CJK TC">金額</font></b></td>
		<td style="border-top: 1px solid #000000; border-bottom: 1px solid #000000; border-left: 1px solid #000000; border-right: 1px solid #000000" align="left" valign=bottom><b><font face="Noto Sans CJK TC">日期</font></b></td>
		<td style="border-top: 1px solid #000000; border-bottom: 1px solid #000000; border-left: 1px solid #000000; border-right: 1px solid #000000" align="left" valign=bottom><b><font face="Noto Sans CJK TC">訂位</font></b></td>
	</tr>
	<tr>
		<td height="17" align="left" valign=bottom><font face="Noto Sans CJK TC">機票</font></td>
		<td align="right" valign=bottom sdval="18000" sdnum="1028;0;#,##0">18,000</td>
		<td align="right" valign=bottom sdval="46390" sdnum="1028;0;YYYY/M/D">2027/1/3</td>
		<td rowspan=2 align="center" valign=middle><font face="Noto Sans CJK TC">北川</font></td>
	</tr>
	<tr>
		<td height="32" align="left" valign=bottom><font face="Noto Sans CJK TC">住宿<br>兩晚</font></td>
		<td align="right" valign=bottom sdval="24000" sdnum="1028;0;#,##0">24,000</td>
		<td align="right" valign=bottom sdval="46391" sdnum="1028;0;YYYY/M/D">2027/1/4</td>
	</tr>
	<tr>
		<td height="17" align="left" valign=bottom><font face="Noto Sans CJK TC">電話</font></td>
		<td align="left" valign=bottom sdnum="1028;0;@">0225463000</td>
		<td align="right" valign=bottom sdval="0.5" sdnum="1028;0;0%">50%</td>
		<td align="left" valign=bottom><br></td>
	</tr>
	<tr>
		<td height="17" align="left" valign=bottom><font face="Noto Sans CJK TC">合計</font></td>
		<td align="right" valign=bottom sdval="42000" sdnum="1028;0;#,##0"><b><u><font color="#FF0000">42,000</font></u></b></td>
		<td align="left" valign=bottom><font face="Noto Sans CJK TC">不含市區的公車和地鐵</font></td>
		<td align="left" valign=bottom><br></td>
	</tr>
</table>
</body>

</html>
`,
    text,
  },
  {
    // Numbers hands its cells to the system's text writer, which gives every look a numbered class.
    app: 'Numbers',
    html: `<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">
<html>
<head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<meta http-equiv="Content-Style-Type" content="text/css">
<title></title>
<meta name="Generator" content="Cocoa HTML Writer">
<meta name="CocoaVersion" content="2685.5">
<style type="text/css">
p.p1 {margin: 0.0px 0.0px 0.0px 0.0px; text-align: center; font: 10.0px 'Helvetica Neue'}
p.p2 {margin: 0.0px 0.0px 0.0px 0.0px; font: 10.0px 'Helvetica Neue'; min-height: 11.0px}
p.p3 {margin: 0.0px 0.0px 0.0px 0.0px; font: 10.0px 'Helvetica Neue'}
p.p4 {margin: 0.0px 0.0px 0.0px 0.0px; text-align: right; font: 10.0px 'Helvetica Neue'}
p.p5 {margin: 0.0px 0.0px 0.0px 0.0px; text-align: right; font: 10.0px 'Helvetica Neue'; color: #ff0000}
span.s1 {text-decoration: underline}
table.t1 {border-collapse: collapse}
td.td1 {background-color: #cfe2f3; border-style: solid; border-width: 1.0px 1.0px 1.0px 1.0px; border-color: #bfbfbf #bfbfbf #bfbfbf #bfbfbf; padding: 4.0px 4.0px 4.0px 4.0px}
td.td2 {border-style: solid; border-width: 1.0px 1.0px 1.0px 1.0px; border-color: #000000 #000000 #000000 #000000; padding: 4.0px 4.0px 4.0px 4.0px}
td.td3 {padding: 4.0px 4.0px 4.0px 4.0px}
</style>
</head>
<body>
<table cellspacing="0" cellpadding="0" class="t1">
  <tbody>
    <tr>
      <td colspan="3" valign="top" class="td1">
        <p class="p1"><b>京都行程 2027</b></p>
      </td>
      <td valign="top" class="td3">
        <p class="p2"><br></p>
      </td>
    </tr>
    <tr>
      <td valign="top" class="td2">
        <p class="p3"><b>項目</b></p>
      </td>
      <td valign="top" class="td2">
        <p class="p3"><b>金額</b></p>
      </td>
      <td valign="top" class="td2">
        <p class="p3"><b>日期</b></p>
      </td>
      <td valign="top" class="td2">
        <p class="p3"><b>訂位</b></p>
      </td>
    </tr>
    <tr>
      <td valign="top" class="td3">
        <p class="p3">機票</p>
      </td>
      <td valign="top" class="td3">
        <p class="p4">18,000</p>
      </td>
      <td valign="top" class="td3">
        <p class="p4">2027/1/3</p>
      </td>
      <td rowspan="2" valign="middle" class="td3">
        <p class="p1">北川</p>
      </td>
    </tr>
    <tr>
      <td valign="top" class="td3">
        <p class="p3">住宿<br>
兩晚</p>
      </td>
      <td valign="top" class="td3">
        <p class="p4">24,000</p>
      </td>
      <td valign="top" class="td3">
        <p class="p4">2027/1/4</p>
      </td>
    </tr>
    <tr>
      <td valign="top" class="td3">
        <p class="p3">電話</p>
      </td>
      <td valign="top" class="td3">
        <p class="p3">0225463000</p>
      </td>
      <td valign="top" class="td3">
        <p class="p4">50%</p>
      </td>
      <td valign="top" class="td3">
        <p class="p2"><br></p>
      </td>
    </tr>
    <tr>
      <td valign="top" class="td3">
        <p class="p3">合計</p>
      </td>
      <td valign="top" class="td3">
        <p class="p5"><span class="s1"><b>42,000</b></span></p>
      </td>
      <td valign="top" class="td3">
        <p class="p3">不含市區的公車和地鐵</p>
      </td>
      <td valign="top" class="td3">
        <p class="p2"><br></p>
      </td>
    </tr>
  </tbody>
</table>
</body>
</html>
`,
    text,
  },
]

/** One cell copied from Google Sheets: no table, and the value behind the text says more than the text. */
export const googleCell: Sample = {
  app: 'Google 試算表的一格',
  html: `<meta charset='utf-8'><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}br {mso-data-placement:same-cell;}--></style><span style="font-size:10pt;font-family:Arial;font-weight:bold;font-style:normal;" data-sheets-root="1" data-sheets-value="{&quot;1&quot;:3,&quot;3&quot;:46390}" data-sheets-numberformat="{&quot;1&quot;:5,&quot;2&quot;:&quot;m\\&quot;月\\&quot;d\\&quot;日\\&quot;&quot;,&quot;3&quot;:1}">1月3日</span>`,
  text: '1月3日',
}

/** Everything a page on the web could try on whoever copies from it. `away` is a server that must hear nothing. */
export const hostile = (away: string): Sample => ({
  app: 'hostile',
  html: `<html><head>
<base href="${away}/base/">
<link rel="stylesheet" href="${away}/link.css">
<style>
@import url("${away}/import.css");
@font-face { font-family: Away; src: url("${away}/font.woff2"); }
:root, :host, body, .sheet { display: none !important; background: red url("${away}/rule.png") !important; }
.sheet-host { visibility: hidden !important; }
.x { font-family: Away, "\\3c /style>\\3cimg src=${away}/value.png onerror=window.hacked=1>"; color: #123456; content: url("${away}/content.png"); }
</style>
<script>window.hacked = 1</script>
<script src="${away}/script.js"></script>
</head><body>
<iframe src="${away}/frame"></iframe>
<object data="${away}/object"></object>
<svg onload="window.hacked=1"><image href="${away}/svg.png"/><style>table{color:red!important}</style></svg>
<table background="${away}/table.png" onpaste="window.hacked=1"><tr>
<td class="y" style="background-image:url('${away}/inline.png');color:rgb(18, 52, 86)">安全<img src="${away}/image.png" onerror="window.hacked=1"></td>
<td><a href="javascript:window.hacked=1">連結</a></td>
<td rowspan="1000000000" colspan="1"><video src="${away}/video.mp4" autoplay></video>影片</td>
</tr></table>
</body></html>`,
  text: '安全	連結	=1+1	=1+1',
})

/** Rows enough to notice how long a paste takes, as Excel would write them. */
export const longTable = (rows: number): Sample => {
  const head = samples[0]?.html.split('<!--StartFragment-->')[0] ?? ''
  const cells = Array.from(
    { length: rows },
    (_, r) =>
      `<tr height=22 style='height:16.5pt'>\r\n  <td height=22 style='height:16.5pt'>項目 ${r}</td>${Array.from({ length: 9 }, (_, c) => `\r\n  <td class=${c % 2 ? 'xl68' : 'xl67'} align=right>${c % 2 ? `2027/1/${(r % 28) + 1}` : `${(r % 900) + 1},000`}</td>`).join('')}\r\n </tr>`,
  )
  return {
    app: 'long',
    html: `${head}<!--StartFragment-->${cells.join('\r\n')}<!--EndFragment--></table></body></html>`,
    text: '',
  }
}
