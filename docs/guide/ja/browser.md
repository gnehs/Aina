[English](../browser.md) · [繁體中文](../zh-TW/browser.md) · 日本語 · [简体中文](../zh-CN/browser.md)

# ブラウザ

AIエージェントが、MCPで本物のChromiumを操作します。その様子はプロジェクトのブラウザのページでリアルタイムに見られ、一時停止、交代、承認もここで行います。ブラウザとログインしたサイトは、人ごと、プロジェクトごとに別々です。画面はほかの人には見えず、管理者にも見えません。AIエージェントは、書き込めるすべてのプロジェクトでブラウザを使えます。あなたがログインしたサイトも使えます。使わせたくないときは、「設定 → AIエージェント」で、そのAIエージェントの「ブラウザの使用を許可」をオフにしてください。プロジェクトのオーナーは、「プロジェクトの設定 → メンバーとAIエージェント」で、そのプロジェクトのブラウザをすべてのAIエージェントに使わせないこともできます。ブラウザはどのプロジェクトにもあり、プロジェクトのページから開きます。ブラウザがツリーのページだった以前のバージョンから更新した場合、AIエージェントが使えるのは、そのブラウザのページを見られたプロジェクトだけです。[パスワードマネージャー](agents.md#密碼管理器)の項目を使ってフォームに入力することもできます。

> コンテナはarm64のUbuntu 24.04（Docker 29）で実際に動かし、下の「動作確認」の1〜6と10に通っています。**GPU（7〜9）は2機種でしか試していません**。RTX 5060 Tiは使えました。UHD 730はサンドボックスに入れないため、AinaはCPUを使います。GPUでの画面のエンコード（8）は5060 Tiで動きますが、最初の版はMacのChromeで再生できませんでした。修正済みですが、このGPUではまだ試し直していません。初めて起動したら、「動作確認」を一通り行ってください。

## よくアクセスするサイトと履歴

新しいタブの検索欄の下に、サイトが 8 件まで並びます。自分で追加したものが先で、残りは最近よく開くサイトです。各サイトのメニューから固定や削除ができます。「履歴」には開いたページが日付ごとに並び、検索、1 件ずつの削除、すべての削除ができます。新しいタブ、「⋮」、または ⌘Y（ほかの OS では Ctrl+H）で開きます。アドレスを入力すると、履歴と自分で追加したサイトから最大 6 件の候補が出ます。Enter は入力した内容に移動します。候補を開くには矢印キーで選ぶか、クリックします。

記録するのは自分のタブで開いたページだけで、AIエージェントの操作は残りません。最大 2,000 件、90 日分です。プロジェクトごとに別々で、本人だけが見られます。「閲覧データを消去」で一緒に消えます。

<a id="pdf"></a>

## ドキュメントをPDFにする

PDFもブラウザサービスが作ります。サービスが有効なら、ドキュメントの「エクスポート…」でPDFを選べて、AIエージェントも`export_node`と`save_export`で作れます。無効なときは選択肢が出ず、ダイアログに理由が表示されます。PDFは1つずつ別のChromiumで印刷します。そのプロファイルは空で、ログイン情報はなく、どのネットワークにも接続できません。作り終わると終了して削除します。Webサイトを開かないため、「ブラウザの使用を許可」の設定には影響されません。

## Composeで起動

Docker 26以降が必要です。ブラウザは別のコンテナです。見えるのは`/data/users`と1つのsocketだけで、データベースやプロジェクトは見えません。

`.env`に`COMPOSE_PROFILES=browser`の1行を加えて起動します。

```sh
docker compose pull && docker compose up -d   # 配布イメージ
docker compose up -d --build                  # ソースからビルド
```

- `/data`をホストのパスからマウントしているとき（Unraidなど）は、[`compose.override.yaml`](install.md#変更はcomposeoverrideyamlに書く)で、`browser`の`/profiles`をその中の`users`フォルダに向けてください。こうすれば、古いバージョンのDockerでも動きます。
- `deploy/browser-seccomp.json`は、Docker標準の一覧に、Chromium自身のサンドボックスに必要な4つのシステムコール（`clone`、`unshare`、`setns`、`chroot`）を加えたものです。これがないとChromiumは起動せず、ページにサンドボックスの問題と表示されます。代わりに`seccomp=unconfined`、`privileged`、`--no-sandbox`を使わないでください。Webページの悪意あるコードを防いでいるのは、このサンドボックスです。
- ブラウザのサービスは、どれがAinaのURLかを知らないとブロックできません。Ainaは接続したときに今のURLを伝え、画面で変更したときにも伝え直します。それまでに`AINA_ORIGIN`が設定されていないか、読み取れないURLが1つでもあると、ブラウザは提供されず、起動ログに`not offered, no_address`と出ます。どのURLも`http://`か`https://`で始めてください。
- Ainaから外したURLも、まだAinaにつながるかもしれないので、ブラウザのサービスを再起動するまでブロックしたままです。ターミナル、自動化、キーも同じです。自動化とキーの場合は、`aina`サービスの再起動が必要です。
- サンドボックスの表示は、ホストでuser namespaceが無効になっているときにも出ます。Debian系は`sysctl kernel.unprivileged_userns_clone`、Ubuntuは`sysctl kernel.apparmor_restrict_unprivileged_userns`で確認してください。
- Chromiumのセキュリティ更新：配布イメージは毎週月曜日に更新され、[アップグレード](install.md#アップグレード)のコマンドで最新になります。自分でビルドしているときは、同じ章の`--build-arg`を見てください。

## aina-singleから移る

`aina-single`は、AinaとChromiumを1つにまとめたイメージです。配布は終了しました。これまでのバージョンは残りますが、Chromiumのセキュリティ更新も含めて、もう更新されません。Composeに移ってください。データはそのまま使え、`aina-single`にはなかったターミナルとアプリのバックエンドも使えるようになります。

1. `docker stop aina && docker rm aina`で、古いコンテナを止めて削除します。データは`/data`にマウントしたボリュームかフォルダにあり、コンテナの中にはありません。
2. [配布イメージを使う](install.md#配布イメージを使う)のとおりにフォルダと`.env`を用意します。まだ起動しないでください。`AINA_ORIGIN`、`PUID`、`PGID`はこれまでと同じにし、`COMPOSE_PROFILES=browser,terminal`を加えます。
3. 同じフォルダの`compose.override.yaml`で、データの場所をComposeに伝えます。`-v aina-data:/data`を使っていた場合：

   ```yaml
   volumes:
     aina-data:
       external: true
       name: aina-data
   ```

   ホストのフォルダをマウントしていた場合は、[変更はcompose.override.yamlに書く](install.md#変更はcomposeoverrideyamlに書く)のとおりにパスを書きます。
4. `docker compose pull && docker compose up -d`を実行します。

ブラウザが要らなければ、これからも`docker run`で`aina`イメージを動かせます。[ソースからビルド](install.md#ソースからビルド)を見てください。

開発用のマシンでAinaを直接動かすときは、システムのChromiumか、Playwrightが入れたものを探して使います。この方法では分離が弱くなります。ブラウザのプログラムとAinaが同じシステムユーザーになり、間にあるのはChromiumのサンドボックスだけです。Chromiumが見つからなくても、Ainaはいつもどおり動きます。理由はブラウザのページと管理者の設定に出ます。

## 設定

「設定 → ブラウザ」で変更します。範囲と既定の値は[すべての設定](install.md#すべての設定)を見てください。

- ブラウザをオフにすると、開いているブラウザは終了します。タブは残り、オンに戻すと元に戻ります。
- メモリの上限を下げても、使用中のブラウザは終了しません。次に起動したときから適用されます。
- ブラウザのメモリは、すべてのタブの合計です。YouTubeのタブは1つで約1 GB使います。すべてのブラウザの合計は、`browser`サービスの`mem_limit`（8 GB）でも制限されます。これは`compose.yaml`でしか変えられません。メモリの少ないホストでは、両方を下げてください。
- **DNS**（「設定 → 内部ネットワークとDNS」）：必要なのは、ホストやルーターでSurgeやClashなどのプロキシツールを使い、サイトが`198.18.x.x`の偽のアドレスに解決される場合だけです。たとえば`1.1.1.1`と入れます。Ainaはそこに本当のアドレスを問い合わせ、公開サイトだと確認してから接続します。ブラウザで開いたサイトの名前は、このDNSサーバーに送られます。こうしたネットワークでは、設定しないとどのサイトも開けません。ターミナルも同じ設定を使います。
- `AINA_BROWSER_ALLOW_PRIVATE`（`host:port`をカンマ区切り）は、内部アドレスの一覧の制限を受けず、サーバー自身やAinaも開けてしまいます。テスト専用なので、画面には出しません。

## GPUアクセラレーション

速くなるのは、Webページそのものの描画です（Intelでは動画のデコードも）。画面をJPEGに圧縮して送る処理は、今までどおりChromiumがCPUで行います。それでも、GPUを使えば描画のぶんのCPU時間が空きます。GPUがあってもなくても、Ainaは毎秒60フレームまで送ります。CPU、ネットワーク、デバイスが追いつかないときはフレームを間引くので、どんどん遅れていくことはありません。画面も自動で軽くなります。

高解像度の画面では、スクロールしている間は通常の解像度で送り、手の動きに早く追いつくようにしています。止めるとすぐに鮮明な画面に戻ります。

NVIDIAで、AinaをHTTPS（または`localhost`）で開いているときは、画面のエンコードもGPUで行い、H.264で送ります。通信量はずっと少なくなります。HTTPでは、必要なデコーダーをブラウザが使わせてくれないため、JPEGのままです。コンテナの`NVIDIA_DRIVER_CAPABILITIES`には`compute`と`video`が必要です。`compose.gpu-nvidia.yaml`には入っていますが、自分で設定を書くときは忘れずに加えてください。エンコードか再生がうまくいかないときは自動でJPEGに戻り、ログに`film:`で始まる行が出ます。エンコードの問題は`browser`に、見ている人のデバイスでの再生の問題は`aina`に出ます。

普通のページでは、ほとんど差がありません。スクロール、アニメーション、動画で違いがわかります。**GPUアクセラレーションがないと、WebページでWebGL（3Dや一部の地図に使われます）を使えません**。LinuxのChromiumがCPUでWebGLを描くときは、GPUプロセスがサンドボックスに入れないため、オフにしています。NVIDIAでは動画のデコードはできません。LinuxのChromiumは、動画をVA-APIでデコードするためです。

GPUが見つからない、使われない、クラッシュを繰り返すときは、自動でCPUに切り替わり、ブラウザはそのまま使えます。`privileged`、`--disable-gpu-sandbox`、`/dev/dri`全体の指定は不要です。加えないでください。

配布イメージ（amd64のみ）を使うときは、下の起動コマンドは飛ばしてください。設定を`.env`に書き、いつもどおり`docker compose pull && docker compose up -d`を実行します。

```sh
COMPOSE_PROFILES=browser
COMPOSE_FILE=compose.yaml:compose.gpu-intel.yaml
RENDER_GID=109
```

- `.env`に書ける`COMPOSE_PROFILES`は1行だけです。ターミナルも使うなら、`browser,terminal`と書いてください。
- `RENDER_GID`の値は、`stat -c %g /dev/dri/renderD128`で出た番号に変えてください。NVIDIAでは`compose.gpu-nvidia.yaml`を使い、この行は書きません。
- `compose.override.yaml`があるときは、`COMPOSE_FILE`の最後に置きます。[変更はcompose.override.yamlに書く](install.md#変更はcomposeoverrideyamlに書く)を見てください。

**Intel**

試したUHD 730は、今のところ使えません。GPUプロセスがサンドボックスに入れないため、AinaはCPUを使います。IntelのMesaドライバーが読み込まれてすぐにバックグラウンドのスレッドを始めることが原因のようで、試した設定ではどれも避けられませんでした。ほかのIntelのGPUは試していませんが、同じドライバーを使います。MesaかChromiumが更新されたら、また試す価値があります。結果は「動作確認」の7でわかります。

1. ホストに`/dev/dri/renderD128`が必要です。Unraidで見つからないときは、`/boot/config/modprobe.d/`で`i915`が無効になっていないか確認し、再起動してください。
2. GPUが2つあるときは、`cat /sys/class/drm/renderD128/device/vendor`でどちらがIntelか確認します。`0x8086`がIntel、`0x10de`がNVIDIAです。128でなければ、`RENDER_NODE=/dev/dri/renderD129`を設定します。
3. 起動します。

   ```sh
   COMPOSE_PROFILES=browser RENDER_GID=$(stat -c %g /dev/dri/renderD128) \
     docker compose -f compose.yaml -f compose.gpu-intel.yaml up -d --build
   ```

**NVIDIA（RTX 5060 Tiなど）**

1. ホストにドライバーとNVIDIA Container Toolkitを入れます。Unraidでは、Appsの「Nvidia-Driver」プラグインに両方入っています。ホストの`nvidia-smi`にGPUが出れば準備完了です。
2. 起動します。

   ```sh
   COMPOSE_PROFILES=browser \
     docker compose -f compose.yaml -f compose.gpu-nvidia.yaml up -d --build
   ```

両方のGPUがあるときは、NVIDIAを使ってください。「自動」もNVIDIAを先に試します。

## 動作確認

ホストで順番に実行します。それぞれ、どうなれば正しいかを書いてあります。

1. `docker compose --profile browser ps`：`aina`がhealthyで、`browser`が実行中です。
2. `docker compose logs browser`：`browser program ready: /usr/lib/chromium/chromium`の行があります。
3. `docker compose exec browser ls /data`：失敗するのが正解です。このコンテナに`/data`はありません。
4. Ainaでプロジェクトのブラウザを開き、自分で`https://example.com`を開きます。ページが見えるはずです。どのサイトも開けないときは、まずコンテナでDNSが使えるか、`docker compose exec browser getent hosts example.com`で確認してください。サンドボックスの表示が出たら、戻ってseccompとuser namespaceを確認します。
5. `http://<NASのIP>`と`http://169.254.169.254`を開きます。どちらも拒否されるはずです。
6. サンドボックス：Webページを開いたまま、ホストで次の2行を実行します。1行目は`0`になるはずです。2行目は、`gpu-process`と`renderer`がどちらも`2`になるはずです（1層はDocker、もう1層はChromium自身のもの）。`1`なら、そのプロセスはサンドボックスに入っていません。

   ```sh
   docker compose top browser | grep -c -- '--no-sandbox\|--disable-gpu-sandbox'
   docker compose exec browser sh -c 'for p in /proc/[0-9]*; do t=$(tr "\0" " " <$p/cmdline | grep -oE "type=(gpu-process|rendere[r])"); [ -n "$t" ] && echo "$t $(grep Seccomp_filters $p/status)"; done'
   ```
7. GPU（設定したときだけ）：Webページを開いて10秒待ち、`docker compose logs browser | grep graphics`を実行します。使われていれば、`using gpu`、`gpu_compositing enabled`と、Chromium自身が報告したGPUの名前が出ます。`using cpu`なら`note`を見てください。`no_device`はデバイスがコンテナに渡されていない、`not_used`はドライバーが動かない、`not_sandboxed`はドライバーは動くがGPUプロセスがサンドボックスに入れない、`gpu_crashed`はクラッシュしてCPUに戻った、という意味です。管理者の設定にも出ます。
8. NVIDIAでのエンコード：HTTPSで、動き続けるページを丸2分見てから、ホストで`nvidia-smi`を実行します。プロセスの一覧に`/opt/aina/h264`がまだあるはずです。開いてすぐに見ても確認になりません。JPEGに戻ったあとも、このプロセスは1分ほど残るためです。`docker compose logs aina browser | grep film:`は、何も出ないはずです。
9. Intelでの動画のデコード：`docker compose exec browser vainfo --display drm --device /dev/dri/renderD128`に`VAEntrypointVLD`が出て、7の`video_decode`が`enabled`になるはずです。
10. `docker compose stop browser`を実行してから、ホストで`ps aux | grep -c '[c]hromium'`を実行します。`0`になるはずです。
