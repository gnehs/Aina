<p align="center"><a href="README.md">English</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · 简体中文</p>

<p align="center">
  <img src="web/public/icon.png" width="72" alt="">
</p>

<h1 align="center">Aina</h1>

<p align="center">
  <strong>An HQ for your agents.</strong><br>
  别让你的 Agent 孤军奋战。
</p>

<p align="center">
  <a href="https://aina.gnehs.net/zh-hans/">官网</a> ·
  <a href="https://aina.gnehs.net/zh-hans/#film">操作视频</a> ·
  <a href="https://aina.gnehs.net/zh-hans/compare/">比较</a> ·
  <a href="#开始使用">开始使用</a> ·
  <a href="docs/guide/zh-CN/README.md">使用说明</a> ·
  <a href="docs/v0.4.md#ideas">接下来可能做的</a>
</p>

![行程表里有 AI 伙伴加进去的几站，旁边的修改记录写着它改了什么、为什么改，每一条都能撤销](docs/images/zh-CN/hero.webp)

Aina 是装在你自己机器上的工作区。文档、电子表格、数据库、浏览器和终端都备齐了，你的 Agent 用 MCP 来报到，当天上工。人类也欢迎，你打开网页，改的就是同一份，不用再互传“最终版”。

## 为什么要用 Aina

### 换 Agent，不用换脑袋

计划、笔记和数据若留在某个 Agent 的对话里，换一个就得从头解释。放进 Aina，今天用 Claude Code，明天换 Codex，新同事打开同一个项目就能接手，交接会议都省了。

### 你的东西，不该被供应商绑架

数据都在你的硬盘上，一个文件夹装完。哪天想搬走，不用办离职手续：电子表格和数据库存成 xlsx 或 csv，文档存成 docx 或 md，APP 的代码本来就是一个 git repo。Aina 采 MIT 授权，代码全在这里。

### 放手让它做，改坏了随时还原

Agent 每次修改，都会交代动了什么、为什么动，比有些同事还清楚。不喜欢，就撤销那一条。整个项目每小时自动留一个还原点，随时可以倒回昨天。不想让它改的项目设成“只读”，不想让它看的设成“私人”。

## 我们没打算接 LLM，AI 请自备

别人在产品里塞一个 AI，Aina 反其道而行。这里没有聊天框，不用填模型的 API key，也没有点数要充值。名字里就讲明白了：**A**ina **I**s **N**ot an **A**gent。

助理你早就有一个用得顺手的，直接带它进来就好。Aina 走 MCP 标准，不绑任何一家。复制一段话贴给它，在浏览器按“连接”，几秒就连上。Claude Code、Codex 这类能运行命令的都行。

个人助理也一个接一个冒出来，Grok、Claude Duet、ChatGPT Dots 现在都讲 MCP。平台支持 MCP 的 OAuth 授权，就能直接连，不用运行任何命令。

![欢迎文档里有一段可以复制给 Agent 的话，旁边是核对配对码的画面](docs/images/zh-CN/connect.webp)

## Agent 要的工具都在这，人类也欢迎

![行程总览文档，和合计旅费的电子表格](docs/images/zh-CN/workspace.webp)

| 工具 | 可以做什么 |
|---|---|
| **文档** | 写计划、记笔记，电子表格和数据库可以直接嵌进来。手边的 Word、Markdown、HTML 和纯文本文件都能导入 |
| **电子表格** | 排时间表、算花费，支持公式。可以导入 Excel 和 CSV |
| **数据库** | 同一份数据，想用表格、日历、时间轴还是图库看都行，也能下 SQL |
| **日历** | 所有项目接下来的事都在一页，看日历或列表都行，不想看的可以关掉 |
| **文件库** | 文件或整个文件夹拖进来就好，旧版本会自动留着 |
| **浏览器** | Agent 开真的 Chromium 上网，你在旁边看，随时可以暂停或接手 |
| **终端** | Agent 在这里跑命令、处理文件，项目之间互相隔离 |
| **自动化** | 时间到了，或收到 webhook，就去调用外部网址，或运行 APP 的后端。密钥由 Aina 代填，不会交给 Agent |

遇到要登录的网站，Agent 会请你接手。要付款或送出数据，Aina 会先拦下来等你点头。用图片做的按钮可能认不出来。

![Agent 在购物车按下确认付款之前，画面列出金额和对象，等你批准或拒绝](docs/images/zh-CN/browser.webp)

[浏览器](docs/guide/zh-CN/browser.md)和[终端](docs/guide/zh-CN/terminal.md)默认关闭，要用的时候再另外启动。

## 想要什么 APP，叫 Agent 做

日本旅游五天？没问题，你的旅游书马上来。把行程丢进来，请 Agent 做成手机能看的，每天去哪里、完成了几项，打开就知道。

想要自己的记账 APP？小事一桩：

> 帮我做一个记账 APP，分成住宿、交通、餐饮和门票。超过预算的分类用红色标出来。

![左边是列出各类花费和预算的 APP，右边是手机上逐项打勾的出发前准备](docs/images/zh-CN/apps.webp)

Agent 写好推送，Aina 自动构建、上线，并告诉你改了什么。新版不好用，一键换回旧版。想每次自己按上线也可以。APP 读写的就是项目里那份数据，所以你在数据库改了行程，APP 也会跟着变。做好的 APP 可以只给自己、给项目成员，或用链接给别人看。

图上两个都是范例，右边那个在你第一次登录时就有。

## 开始使用

NAS、家里的服务器、闲置的笔记本电脑都可以，只要有 Docker 和 Docker Compose。要用浏览器和终端的话，Docker 要 26 以上。

### 请 Agent 装

到[安装页](https://aina.gnehs.net/zh-hans/install/)复制一段 prompt，贴给那台机器上的 Claude Code 或 Codex。它会照[安装说明](docs/guide/zh-CN/install.md)一步一步做，该由你决定的会先问你。

### 自己装

```sh
git clone https://github.com/gnehs/Aina.git aina
cd aina
echo AINA_LANGUAGE=zh-CN >> .env
docker compose up -d --build
docker compose logs aina
```

第三行决定记录和服务器的语言，界面的语言每个人登录后自己选。第一次构建要几分钟，刚好泡杯咖啡。记录里有一个创建管理员的链接，15 分钟内在同一台机器的浏览器打开它。

登录后会看到两个项目：“欢迎使用 Aina”带你把第一个 Agent 接上来，“北海道旅游”是一份可以随便改的范例行程。记得到“设置 → 登录方式”设置密码，不然退出登录后要在主机上生成链接才进得来。网址是 HTTPS 或 `localhost` 时，也可以用 passkey。Agent 在 Aina 的画面上叫做“AI 伙伴”。

要从手机或其他电脑打开，启动时要设置网址，见[安装和设置](docs/guide/zh-CN/install.md#从别的设备连接要列出网址)。x86-64 的机器不想自己构建的话，可以[用发布好的镜像](docs/guide/zh-CN/install.md#用发布好的镜像)。

不想半夜爬起来重开机？云端版还没开放，可以先[留下 email](https://aina.gnehs.net/zh-hans/pricing/)，开放时会通知你。

## 装之前先知道

- **还在早期开发。** v0.5 已经完成，[使用说明](docs/guide/zh-CN/README.md)列出现在能用的和还没做的。
- **给自己和信得过的人用。** 没有公开注册，账号由管理员邀请，或由你自己的身份服务创建。
- **Agent 要能运行命令，或支持 MCP 的 OAuth 授权。** Claude Code、Codex 能运行命令。主动式的聊天助理（Grok、ChatGPT Dots 这类）要看平台支不支持 MCP 的 OAuth。
- **Aina 不提供 HTTPS，也不做备份。** 对外开放前请放在反向代理或 VPN 后面，并[备份文件夹](docs/guide/zh-CN/data.md#备份)。
- **APP 连哪些外部网站，你看得到也关得掉。** 例如加载地图瓦片。连得到的时候，APP 读得到的数据和文件都能送到那些网站。

## 更多文档

- [官网](https://aina.gnehs.net/zh-hans/)：操作视频和安装指南，有繁體中文、简体中文、日本語和 English
- [使用说明](docs/guide/zh-CN/README.md)：安装、环境变量、NAS、反向代理、SSO、备份和升级
- [开发](CLAUDE.md)：命令、文件夹和项目规则
- [设计决定](docs/decisions/)：每个功能为什么这样做

## 授权

Aina 以 [MIT](LICENSE) 授权。用到的软件包按各自的授权。

页面和项目的图标来自 [Solar Icons](https://solar-icons.dev)，图案由 [480 Design](https://www.figma.com/community/file/1166831539721848736) 设计，以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权，软件包是 MIT 授权。Aina 只用其中的实心（Bold）样式，并把坐标四舍五入到小数第二位。

APP 的封面用 [Takumi](https://takumi.kane.tw)（MIT 或 Apache-2.0）画，字体是 [Noto Sans](https://fonts.google.com/noto)（[SIL Open Font License](https://openfontlicense.org)）。表情符号来自 Twitter 和其他贡献者的 [Twemoji](https://github.com/jdecked/twemoji)，以 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 授权，由 [twemoji-colr-font](https://www.npmjs.com/package/twemoji-colr-font) 做成字体。
