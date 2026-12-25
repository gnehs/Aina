import { megabytes } from '../megabytes'
import type { ProgramWords } from '../text-programs'

const browser = {
  /** Said in the middle of a page's text, so never in words a page would use. */
  page: {
    hidden: '〔人が入力した内容のため、提供しません〕',
    captcha: '〔人間かどうかの確認です。request_helpで持ち主に対応を頼んでください〕',
  },
  notReady: {
    off: 'ブラウザが有効になっていません。管理者が「設定」の「ブラウザ」で有効にできます',
    absent: 'このサーバーにはブラウザがありません',
    no_chromium:
      'サーバーにChromiumが見つからないため、ブラウザを使えません。管理者にインストールしてもらうか、AINA_CHROMIUMで場所を指定してもらってください',
    no_program:
      'ブラウザのサービスから応答がないため、今はブラウザを使えません。管理者に、ガイドの「ブラウザ」の章に沿って、browserサービスが起動しているか確認してもらってください',
    no_address:
      'ブラウザのサービスがAina自身のURLを受け取っていないか、読み取れないURLがあり、ページからAinaへの接続を防げないため、提供していません。URLはAinaが接続したときに伝えます。この状態が続く場合は、管理者にAINA_ORIGINを確認してもらってください。URLはすべてhttp://またはhttps://で始め、変更後は再起動が必要です',
  },
} as const

const terminal = {
  notReady: {
    off: 'ターミナルが有効になっていません。管理者が「設定」の「ターミナル」で有効にできます',
    absent:
      'このサーバーにはターミナルのサービスがありません。管理者に、ガイドの「ターミナル」の章に沿って追加してもらってください。コンテナ1つだけの構成ではプロジェクトどうしを分離できないため、提供していません',
    no_program:
      'ターミナルのサービスから応答がないため、今は使えません。管理者に、ガイドの「ターミナル」の章に沿って、terminalサービスが起動しているか確認してもらってください',
    closed: 'サーバーを終了しています。あとでもう一度お試しください',
    system:
      'ターミナルが起動時の分離チェックに通らなかったため、提供していません。管理者にterminalサービスのログを確認してもらってください',
    no_users:
      'ターミナルのサービスがユーザーを切り替えられず、プロジェクトどうしを分離できないため、提供していません。管理者に、ガイドの「ターミナル」の章に沿ってコンテナのcap_addを設定してもらってください。一般ユーザーで実行しないでください',
    no_network:
      'ターミナルのサービスがプロジェクトごとのネットワークを作れないため、提供していません。管理者に、ガイドの「ターミナル」の章に沿ってコンテナのseccompを設定してもらってください',
    not_apart:
      'ターミナルの分離チェックに通らなかった項目があるため、提供していません。どの項目かはterminalサービスのログにあります。管理者に確認してもらってください',
    missing_tools:
      'ターミナルのサービスに必要なツールがないため、提供していません。管理者に、ガイドにあるイメージへ変更してもらってください',
    no_address:
      'ターミナルのサービスがAina自身のURLを受け取っていないか、読み取れないURLがあり、コマンドからAinaへの接続を防げないため、提供していません。URLはAinaが接続したときに伝えます。この状態が続く場合は、管理者にAINA_ORIGINを確認してもらってください。URLはすべてhttp://またはhttps://で始め、変更後は再起動が必要です',
  },
  /** What a command's git reads once its command has ended. git shows it after `remote: `. */
  gitExpired: 'このコマンドは終了しているため、その権限でリポジトリに接続することはできません\n',
  /** Before a command whose packages went while nobody used them (docs/decisions/74-terminal-space.md). */
  packages: {
    installing: '容量を空けるためにパッケージを削除していました。再インストールしてからコマンドを実行します',
    notInstalled:
      '~/appのパッケージを再インストールできませんでした。理由は上に表示されています。パッケージが必要な場合は、cd ~/app && pnpm installを実行してください',
  },
  npmOnlyPackages:
    'ここでnpmからできるのは、公開パッケージのダウンロードだけです。公開、ログイン、検索、監査はできません。インストールはpnpm add <パッケージ名>、バージョンの確認はpnpm view <パッケージ名> versionsを使ってください',
  /** What a refused connection reads, so the agent knows whom to ask for what. */
  refused: {
    not_listed: (host: string) =>
      `このプロジェクトのコマンドは${host}に接続できません。必要な場合は、プロジェクトのオーナーに、ターミナルのノードの「許可したサイト」へ${host}を追加してもらってください\n`,
    not_opened: (host: string) =>
      `${host}に接続できません。内部ネットワークのアドレスです。先に管理者が「設定」でターミナルに許可し、そのあとプロジェクトのオーナーがターミナルのノードで許可する必要があります\n`,
    aina: () => 'ターミナルからAinaに接続することはできません。データの読み書きにはAinaのツールを使ってください\n',
    never: (host: string) =>
      `${host}に接続できません。サーバー自身、サーバーのコンテナネットワーク、または許可できないアドレスです\n`,
    stand_in: (host: string) =>
      `${host}に接続できません。サーバーのネットワークが、サイトを仮のアドレスに置き換えています。管理者に「設定 → 内部ネットワークとDNS」でDNS（例：1.1.1.1）を入力してもらってください\n`,
  },
} as const

/** Why the server side of apps does not run here (docs/decisions/28). */
const backend = {
  off: '管理者が「設定」でアプリのバックエンドをオフにしています',
  absent: 'このAinaではターミナルのサービスが動いていないため、バックエンドは実行されません',
  no_program:
    'ターミナルのサービスから応答がないため、今はアプリのバックエンドを実行できません。管理者に、ガイドの「ターミナル」の章に沿って、terminalサービスが起動しているか確認してもらってください',
  mac: 'Macでは分離が弱いため、アプリのバックエンドを実行するには、AINA_TERMINAL=macosを付けてAinaを起動する必要があります',
  system:
    'アプリのバックエンドが起動時の分離チェックに通らなかったため、実行しません。管理者にterminalサービスのログを確認してもらってください',
  no_users:
    'ターミナルのサービスがユーザーを切り替えられず、バックエンドを分離できないため、実行しません。管理者に、ガイドの「ターミナル」の章に沿ってコンテナのcap_addを設定してもらってください。一般ユーザーで実行しないでください',
  no_network:
    'ターミナルのサービスが、ネットワークのない環境をバックエンド用に作れないため、実行しません。管理者に、ガイドの「ターミナル」の章に沿ってコンテナのseccompを設定してもらってください',
  no_landlock:
    'このコンピューターのLinuxカーネルでは、バックエンドどうしのファイルとプロセスを分離できないため、実行しません。管理者に、ガイドの「アプリのバックエンドに必要なカーネル」の章に沿って確認してもらってください',
  old_compose:
    'terminalサービスを起動したcompose.yamlが古く、バックエンド用の/usr/ainaの18行がないため、実行しません。管理者に、ガイドの「compose.yamlを更新」の章に沿って追加し、起動し直してもらってください。/run/aina-backendで始まる古い行がある場合は、その18行に置き換えます',
  not_apart:
    'アプリのバックエンドの分離チェックに通らなかった項目があるため、実行しません。どの項目かはterminalサービスのログにあります。管理者に確認してもらってください',
  missing_tools:
    'ターミナルのサービスに必要なツールがないため、アプリのバックエンドを実行しません。管理者に、ガイドにあるイメージへ変更してもらってください',
  cannot_start:
    '現在の上限ではバックエンドのプロセスを1つも起動できないため、実行しません。管理者に「設定」で「アプリのバックエンド1プロセスのメモリ」を調整し、既定の512 MBに戻して試してもらってください',
  /** What a program is told of a call of its `env`, or an answer, that is not sent. */
  callTooLarge: (mb: number) => `Ainaに一度に送れるデータは${mb} MBまでです。何回かに分けてください`,
  badCall: (path: number, kb: number, depth: number) =>
    `この呼び出しは形式が正しくないか、長すぎる項目があります。パスは${path.toLocaleString('ja')}文字まで、ヘッダーは200個まで、合計${kb} KBまで、データの入れ子は${depth.toLocaleString('ja')}階層までです`,
  badResponse: (kb: number) =>
    `バックエンドの応答を使えません。ステータスは200から599まで、ヘッダーは200個まで、合計${kb} KBまでにしてください`,
  answerTooLarge: (mb: number) =>
    `結果が${mb} MBを超えるため、一度に返せません。範囲を狭めて、何回かに分けて読んでください`,
  tooManyCalls: '同時に行っている呼び出しが多すぎます。前の呼び出しが終わってから送ってください',
  answersUnread: '前に受け取ったデータをまだ読み終えていません。読み終えてから送ってください',
} as const

/** What is wrong with the name of a file, a folder or a tag. */
const fileName = {
  nameBlank: '名前を空白にすることはできません',
  nameShape: '名前の前後に空白を入れることと、.や..という名前にすることはできません',
  nameChars: '名前に/、\\、制御文字は使えません',
  nameLong: '名前が長すぎます。255バイト（日本語で約85文字）までです',
  folderShape: 'フォルダは/で区切ります。途中に空の階層を入れることはできません',
  folderLong: 'フォルダの階層が深すぎるか、名前が長すぎます',
  tagShape: 'タグを空白にすることはできません。改行と制御文字も使えません',
  tagLong: 'タグが長すぎます。50文字までです',
} as const

/** What is wrong with the value of a setting, on its own or beside another. */
const settingValue = {
  onOff: 'onかoffを入力してください',
  number: (min: number, max: number) => `${min}から${max}までの整数を入力してください`,
  tooLong: (max: number) => `${max}文字までです`,
  oddCharacters: '見えない文字が含まれています。入力し直してください',
  empty: '空欄にはできません',
  issuer: 'https://で始まるURLを入力してください。ユーザー名、パスワード、?以降は含めません',
  origin: (given: string) =>
    `「${given}」はURLではありません。http://またはhttps://で始め、後ろにパスを付けないでください（例：https://aina.example.com）`,
  tooMany: (max: number) => `${max}件までです`,
  proxies:
    'プロキシの段数（1から10）か、カンマで区切ったアドレスまたはネットワーク範囲を入力してください（例：172.18.0.0/16）',
  server: (given: string) => `「${given}」はIPアドレスではありません（例：1.1.1.1）`,
  timezone: 'このタイムゾーンは認識できません（例：Asia/Tokyo）',
  choice: (options: readonly string[]) => `次のどれかを入力してください：${options.join('、')}`,
  secret: '長すぎるか、見えない文字が含まれています',
  longerThanMost: (max: number) => `「コマンドの最長実行時間」（${max}分）を超えることはできません`,
  largerThanProject: (max: number) => `プロジェクトごとのファイルの合計（${megabytes(max)}）を超えることはできません`,
  clientId: '認証サービスのURLがある場合は、Client IDも必要です',
} as const

export const programs: ProgramWords = {
  browserWords: browser,
  terminalWords: terminal,
  backendWords: backend,
  fileNameWords: fileName,
  settingValueWords: settingValue,
}
