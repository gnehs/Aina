import type { DevWords } from './text'

export const text: DevWords = {
  notInApp: 'アプリのフォルダで実行してください。例：cd ~/app/apps/<名前>',
  onlyInAina: 'Ainaのターミナルの中でだけ実行できます',
  packagesFailed:
    'パッケージをインストールできなかったため、起動していません。理由は上に出ています。package.jsonとpnpm-lock.yamlが合っていないときは、~/appでpnpm installを実行してください',
  another:
    'このプロジェクトでは、すでに別のアプリを開発中です。同時に開発できるのは1つだけです。そのaina-devを止めてから、もう一度実行してください。',
  failed: (why: string) => `開発サーバーを起動できませんでした：${why}`,
  running: (name: string, path: string) => `開発サーバーを実行中：${name}。Ainaで${path}を開いてください`,
}
