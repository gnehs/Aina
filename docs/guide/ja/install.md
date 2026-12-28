[English](../install.md) · [繁體中文](../zh-TW/install.md) · 日本語 · [简体中文](../zh-CN/install.md)

# インストールと設定

## Dockerで起動

DockerとDocker Composeが必要です。ブラウザとターミナルのコンテナには、Docker 26以降が必要です。AIエージェントが作るアプリのバックエンドも動かすときは、ホストのカーネルにも条件があるので、[先に確認してください](#アプリのバックエンドに必要なカーネル)。インストールの方法は2つあります。配布イメージを使う方法（次の章。amd64のNASならこちら）と、[ソースからビルド](#ソースからビルド)する方法です。

### 配布イメージを使う

`main`へのプッシュと`v*`タグのたびに、GitHub Actionsがイメージを`ghcr.io/gnehs/`にプッシュします。今のところamd64だけです。手元にソースコードは必要ありません。

**ARMのマシンでは、[ソースからビルド](#ソースからビルド)に進んでください**。`uname -m`で`aarch64`か`arm64`と出るマシンで、AppleシリコンのMacやRaspberry Piが当てはまります。こうしたマシンでも手順2は成功し、手順4の`docker compose pull`で初めて失敗します。そのときComposeは`docker compose build aina`を実行するよう勧めますが、このフォルダにソースコードはないので、ビルドできません。

1. フォルダを作ります。

   ```sh
   mkdir aina
   cd aina
   ```

2. そのフォルダで、`compose.yaml`と必要なファイルをイメージから取り出します。

   ```sh
   docker create --pull always --name aina-deploy ghcr.io/gnehs/aina-deploy:main -
   docker cp aina-deploy:/aina/. .
   docker rm aina-deploy
   ```

   ログインは不要です。1行目で`denied`か`unauthorized`と出たら、そのイメージは公開されていないので、ログインが必要です。GitHubの「Settings → Developer settings → Personal access tokens → Tokens (classic)」で、`read:packages`だけにチェックを付けたトークンを作ります（fine-grained tokenはghcr.ioで使えません）。次の行を実行し、パスワードを聞かれたらトークンを貼り付けてください。Dockerが`~/.docker/config.json`に保存します。

   ```sh
   docker login ghcr.io -u GitHubのユーザー名
   ```

3. 同じフォルダに`.env`を作ります。

   ```sh
   AINA_REGISTRY=ghcr.io/gnehs/
   AINA_TAG=main
   AINA_ORIGIN=http://192.168.1.10:3000
   AINA_LANGUAGE=ja
   # AINA_PORT=3000
   PUID=1000
   PGID=1000
   # COMPOSE_PROFILES=browser,terminal
   ```

   `192.168.1.10:3000`は、ブラウザでAinaを開くときのURLに変えてください。`PUID`と`PGID`は[ファイルの所有者](#ファイルの所有者)を見てください。`AINA_TAG`には、`main`、バージョン番号（`1.2.3`など）、`sha-`で始まる特定のビルドを指定できます。手順2でも同じタグを使ってください。`AINA_LANGUAGE`は、ログとサーバーのコマンドの言語で、全員の既定の言語にもなります。最初の起動の前に書いておいてください。[言語](#言語)を見てください。

   8080など別のポートを使うときは、`# AINA_PORT=3000`を`AINA_PORT=8080`に変え、`AINA_ORIGIN`のポートも8080に変えます（リバースプロキシの内側に置くなら、同じでなくてもかまいません）。`AINA_ORIGIN`だけを変えると、コンテナは3000のままなので、そのURLは開けません。
4. 起動します。

   ```sh
   docker compose pull && docker compose up -d
   ```

5. `docker compose logs aina`でログを見ます。最初の管理者を作るリンクが出ています。[ソースからビルド](#ソースからビルド)の手順3と4に進み、アカウントを作ってログイン方法を設定してください。

### 変更はcompose.override.yamlに書く

`compose.yaml`はファイルを取り出し直すと上書きされるので、編集しないでください。自分の変更は、同じフォルダの`compose.override.yaml`に書けば、Composeが自動で合わせます。たとえば、データをホストのパスに置くときは：

```yaml
services:
  aina:
    volumes:
      - /mnt/cache/appdata/aina:/data
  browser:
    volumes:
      - /mnt/cache/appdata/aina/users:/profiles
  terminal:
    volumes:
      - /mnt/cache/appdata/aina/workspaces:/workspaces
```

`.env`で`COMPOSE_FILE`を設定しているとき（GPUアクセラレーションに必要です）、Composeは**そこに書いたファイルだけを読み**、`compose.override.yaml`は自動で読まれなくなります。一番最後に加えてください。

```sh
COMPOSE_FILE=compose.yaml:compose.gpu-intel.yaml:compose.override.yaml
```

加え忘れると、上の例のAinaは空の名前付きボリュームで起動し、データがすべて消えたように見えます。止めて、このファイルを加え、`docker compose up -d`を実行すれば、元どおりになります。

### ソースからビルド

1. ソースコードを取得し、リポジトリのルート（`compose.yaml`の隣）に`.env`を作って起動します。すでに`.env`があるときは、次のコマンドは中身に触れません。変えたいときは、ファイルを直接編集してください。

   ```sh
   git clone https://github.com/gnehs/Aina.git aina
   cd aina
   [ -e .env ] || cat > .env <<END
   AINA_ORIGIN=http://192.168.1.10:3000
   AINA_LANGUAGE=ja
   # AINA_PORT=3000
   PUID=$(id -u)
   PGID=$(id -g)
   END
   docker compose up -d --build
   ```

   `192.168.1.10:3000`は、ブラウザでAinaを開くときのURLに変えてください。`PUID`と`PGID`は`/data`のファイルの所有者で、上のコマンドは自分の番号を入れます。rootで実行しているときは、別のアカウントに変えてください。下の「ファイルの所有者」を見てください。`AINA_LANGUAGE`は、ログとサーバーのコマンドの言語で、全員の既定の言語にもなります。最初の起動の前に書いておいてください。[言語](#言語)を見てください。最初のビルドには数分かかります。

   8080など別のポートを使うときは、`# AINA_PORT=3000`を`AINA_PORT=8080`に変え、`AINA_ORIGIN`のポートも8080に変えます（リバースプロキシの内側に置くなら、同じでなくてもかまいません）。`AINA_ORIGIN`だけを変えると、コンテナは3000のままなので、そのURLは開けません。

   `AINA_ORIGIN`、`AINA_PORT`、`AINA_LANGUAGE`、`PUID`、`PGID`、`UMASK`、`COMPOSE_PROFILES`は、必ず`.env`に書いてください。`compose.yaml`で1つのサービスの分だけを変えないでください。複数のコンテナが使う値なので、1つだけ変えると、ブラウザとターミナルが提供されなかったり、ファイルを開けなかったりします。ほかの設定は、インストールしたあとに画面で変えられます。下の「設定」を見てください。
2. コンテナがhealthyになるまで待ち、ログを見ます。

   ```sh
   docker compose ps
   docker compose logs aina
   ```

3. ログに「アカウントがまだありません」の行があり、その下に最初の管理者を作るリンクが出ています。ブラウザで開き、アカウント名と表示名を入力して送信すると、そのままログインした状態になります。タイムゾーンはブラウザから取得し、あとで「設定 → プロフィール」で変えられます。リンクは15分間有効で、使えるのは1回だけです。期限が切れたら、コンテナを再起動すれば（`docker compose restart aina`）、ログに新しいリンクが出ます。管理者ができると、このリンクは出なくなります。
4. 「設定 → ログイン方法」で、パスワードを設定するか、パスキーを追加します。新しいアカウントにはどちらもなく、設定しないままログアウトすると、戻る方法は次の手順のログインリンクだけになります。パスキーを使えるのは、HTTPSのURLと`localhost`だけです。HTTPでLAN内のIPから開くときは、パスワードを設定してください。
5. パスワードもパスキーも使えないときは、ホストでワンタイムログインリンクを作ります。

   ```sh
   docker compose exec aina bun server/src/cli.ts login-link <アカウント名>
   ```

   リンクが出ます。15分間有効で、使えるのは1回だけです。ログインの状態は、30日間使わないか、ログインから180日たつまで続きます。

Composeを使わないときは、`docker run`を使います。

```sh
docker build -t aina .
docker run -d --name aina --restart unless-stopped --stop-timeout 20 \
  -p 3000:3000 -e AINA_ORIGIN=http://192.168.1.10:3000 -e AINA_LANGUAGE=ja \
  -e PUID=1000 -e PGID=1000 -v aina-data:/data \
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID \
  --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777 \
  aina
```

`--read-only`から`--tmpfs`までの2行は、`compose.yaml`の`aina`サービスと同じ制限をコンテナにかけるものです。省かないでください。これで、コンテナが書き込めるのは`/data`とメモリ上の`/tmp`だけになり、サーバーはシステムの権限を一切得られません。`--cap-add`が1つでも欠けると、コンテナがファイルの所有者を変えたりユーザーを切り替えたりできず、起動してすぐに終了することがあります。理由はログに出ます。

### ほかのデバイスから接続

Ainaは、「設定 → URLとプロキシ」にあるURLにだけ応答します。最初の起動の前は画面で設定できないので、`AINA_ORIGIN`で1つ指定し、ほかのURLはあとで画面から追加してください。何も設定しないと、このマシン自身の名前にだけ応答します。`http://localhost:<ポート>`、`http://127.0.0.1:<ポート>`、`http://[::1]:<ポート>`で、ポートはサーバーが実際に待ち受けているものです。一覧にないLAN内のIP、ホスト名、ドメインへのリクエストは、読み取りだけでもすべて403になり、応答に何を設定すればよいかが出ます。起動ログにも、どこから接続できるかが1行出ます。

これはDNSリバインディングを防ぐためです。他人のサイトは、自分のドメインをあなたのマシンに向けることができ、そうするとブラウザは、あなたのAinaのログインCookieを付けて読み書きしてしまいます。Ainaは設定されたURLだけを認めるので、こうしたリクエストは必ず拒否されます。

LAN内のIPで開くときは、最初の起動の前にこう設定します。

```sh
# .env
AINA_ORIGIN=http://192.168.1.10:3000
```

そのあと`docker compose up -d`を実行します。

複数のURLを使うときは、画面で1行に1つずつ入れます。最初の1つは共有リンクや案内に使われ、ログインしていない人にも見えます。内部アドレスではなく、外部向けのURLにしてください。変更するときは、今使っているURLも一覧に入れておかないと保存できません。

Dockerで外側のポートを3000以外にしたとき（`-p 8080:3000`など）、コンテナの中のサーバーには外側のポートがわかりません。同じマシンで`http://localhost:8080`を開くだけでも、`AINA_ORIGIN=http://localhost:8080`を設定してください。Composeでは、`AINA_ORIGIN`を設定しなければ`http://localhost:<AINA_PORT>`になります。

`/healthz`はURLを確認しないので、Dockerのヘルスチェックや監視ツールは、どのアドレスでも使えます。

## 設定

管理者が、「設定」の「サーバー」グループで変更します。1つの項目につき1ページです。変更はすぐに反映され、再起動はいりません。そうでないものには、その旨が書いてあります。だれが何を変えたかは、「設定 → ログとその他」に残ります。

**画面で保存した値が優先されます。環境変数が使われるのは、画面で変えていないあいだだけです**。そのため、今までの環境変数はそのまま使えます。画面で一度変えると、その項目の環境変数は使われなくなり、設定をリセットすると、また使われます。シークレットは暗号化して保存します。画面には「設定済み」とだけ出て、入れ替えはできても、読み出すことはできません。

### 設定のせいで開けなくなったとき

ページが開かないときやログインできないときは、サーバーでコマンドを実行します。サーバーの実行中でも使え、1秒以内に反映されます。

```sh
bun run --cwd server settings                      # すべての設定、値、どこから来たかを表示
bun run --cwd server settings reset origins        # 1つを環境変数か既定の値に戻す
bun run --cwd server settings reset sso            # SSO全体を戻す
bun run --cwd server settings reset all            # すべて戻す
bun run --cwd server settings set origins http://192.168.1.10:3000
```

Dockerでは、`docker compose exec aina bun server/src/cli.ts settings reset origins`のように書きます。シークレットは`set`では入力できません。コマンドがシェルの履歴に残るためです。画面で入力してください。

保存した値が壊れていても、サーバーは起動します。最後に使えた値を使い、ログと画面で知らせます。

### 言語

画面は、繁體中文、English、日本語、简体中文に対応しています。

- **各自で選べます**。「設定 → プロフィール」の「言語」です。選ぶまでは、ブラウザに合わせます。
- **サーバーの既定の言語**は、管理者が「設定 → 一般」の「既定の言語」で決めます。まだ言語を選んでおらず、ブラウザの言語にもAinaが対応していない人に使われます。ログとサーバーのコマンドの言語でもあり、持ち主が言語を選んでいないAIエージェントが読む説明の言語でもあります。
- **最初の起動の前**に`.env`の`AINA_LANGUAGE`（`zh-TW`、`en`、`ja`、`zh-CN`）で設定しておくと、ログも、管理者を作るリンクの案内も、その言語になります。設定しないと`LC_ALL`と`LANG`を見て、どちらもなければ繁体字中国語になります。Composeがコンテナに渡すのは`AINA_LANGUAGE`だけです。
- コンテナが最初に出す数行のログ（`PUID`やファイルの所有者について）は、画面の設定ではなく、いつも環境変数に従います。
- 言語を変えても、アプリの中身や、すでに書いた内容は変わりません。

### すべての設定

この表には、サーバーが使う環境変数がすべて載っています。複数のコンテナに必要なもの（`AINA_ORIGIN`、`AINA_PORT`、`AINA_LANGUAGE`、`PUID`、`PGID`、`UMASK`）は`.env`に、ほかは`compose.yaml`の該当するサービスに書きます。画面で変えたものはAinaがほかのサービスに伝えるので、Composeを一緒に変える必要はありません。

<!-- settings:doc -->

**一般**

| 項目 | 既定値 | 範囲 | 反映のタイミング | 環境変数 |
| --- | --- | --- | --- | --- |
| 既定の言語 | 繁體中文 | 繁體中文、English、日本語、简体中文 | すぐに反映 | `AINA_LANGUAGE`、`LC_ALL`、`LANG` |

**ログインとSSO**

| 項目 | 既定値 | 範囲 | 反映のタイミング | 環境変数 |
| --- | --- | --- | --- | --- |
| 認証サービスのURL | 空欄 | — | すぐに反映 | `AINA_OIDC_ISSUER` |
| Client ID | 空欄 | — | すぐに反映 | `AINA_OIDC_CLIENT_ID` |
| Client secret | 空欄 | — | すぐに反映 | `AINA_OIDC_CLIENT_SECRET`、`AINA_OIDC_CLIENT_SECRET_FILE` |
| ボタンに表示する名前 | SSO | — | すぐに反映 | `AINA_OIDC_NAME` |
| 自分で参加できるグループ | 空欄 | — | すぐに反映 | `AINA_OIDC_GROUP` |
| 管理者のグループ | 空欄 | — | すぐに反映 | `AINA_OIDC_ADMIN_GROUP` |

**URLとプロキシ**

| 項目 | 既定値 | 範囲 | 反映のタイミング | 環境変数 |
| --- | --- | --- | --- | --- |
| URL | 空欄 | — | すぐに反映 | `AINA_ORIGIN` |
| リバースプロキシ | 空欄 | — | すぐに反映 | `AINA_TRUSTED_PROXIES` |

**ファイル**

| 項目 | 既定値 | 範囲 | 反映のタイミング | 環境変数 |
| --- | --- | --- | --- | --- |
| 1ファイルの上限 | 2048 | 1–1048576 MB | すぐに反映 | `AINA_MAX_FILE_MB` |
| プロジェクトごとのファイルの合計 | 51200 | 1–104857600 MB | すぐに反映 | `AINA_MAX_PROJECT_FILES_MB` |
| 縮小画像キャッシュの上限 | 2048 | 1–104857600 MB | すぐに反映 | `AINA_PICTURES_CACHE_MB` |
| 内蔵地図 | オン | オン、オフ | すぐに反映 | `AINA_MAPS` |
| 地図キャッシュの上限 | 5120 | 1–104857600 MB | すぐに反映 | `AINA_MAPS_CACHE_MB` |

**ブラウザ**

| 項目 | 既定値 | 範囲 | 反映のタイミング | 環境変数 |
| --- | --- | --- | --- | --- |
| ブラウザを提供 | オン | オン、オフ | すぐに反映 | `AINA_BROWSER` |
| 同時に開けるブラウザ | 4 | 1–50 個 | 新しく開くものから反映 | `AINA_BROWSER_MAX` |
| 1人が同時に開ける数 | 2 | 1–50 個 | 新しく開くものから反映 | `AINA_BROWSER_MAX_PER_PERSON` |
| ブラウザ1つのメモリ | 4096 | 512–65536 MB | 下げた場合、使用中のものはそのまま | `AINA_BROWSER_MEMORY_MB` |
| 使わないときに終了するまで | 10 | 1–1440 分 | すぐに反映 | `AINA_BROWSER_IDLE_MINUTES` |
| GPUでページを描画 | 使わない | 使わない、自動、Intel、NVIDIA | 次の起動から反映 | `AINA_BROWSER_GPU` |

**ターミナル**

| 項目 | 既定値 | 範囲 | 反映のタイミング | 環境変数 |
| --- | --- | --- | --- | --- |
| ターミナルを提供 | オン | オン、オフ | すぐに反映 | `AINA_TERMINAL` |
| 同時に実行できるコマンド | 4 | 1–50 件 | 新しく開くものから反映 | `AINA_TERMINAL_COMMANDS` |
| コマンドの通常の実行時間 | 10 | 1–1440 分 | 新しく開くものから反映 | `AINA_TERMINAL_MINUTES` |
| コマンドの最長実行時間 | 60 | 1–1440 分 | 新しく開くものから反映 | `AINA_TERMINAL_MAX_MINUTES` |
| プロジェクトごとのメモリ | 2048 | 128–262144 MB | 下げた場合、使用中のものはそのまま | `AINA_TERMINAL_MEMORY_MB` |
| プロジェクトごとの作業フォルダ | 10240 | 100–10485760 MB | 下げた場合、使用中のものはそのまま | `AINA_TERMINAL_DISK_MB` |
| 使わないときに停止するまで | 30 | 1–1440 分 | すぐに反映 | `AINA_TERMINAL_IDLE_MINUTES` |
| プロジェクトごとのプロセス数 | 200 | 20–10000 個 | 下げた場合、使用中のものはそのまま | `AINA_TERMINAL_PROCESSES` |
| ディスクに残す最小の空き容量 | 1024 | 100–1048576 MB | すぐに反映 | `AINA_TERMINAL_MIN_FREE_MB` |
| アプリのバックエンドを実行 | オン | オン、オフ | すぐに反映 | `AINA_APP_BACKEND` |
| アプリのバックエンド1プロセスのメモリ | 512 | 320–4096 MB | 新しく開くものから反映 | `AINA_APP_BACKEND_MEMORY_MB` |
| アプリのバックエンドの同時プロセス数 | 16 | 1–16 個 | すぐに反映 | `AINA_APP_BACKEND_TOTAL` |
| 1つのアプリの最大プロセス数 | 8 | 1–16 個 | すぐに反映 | `AINA_APP_BACKEND_PER_APP` |
| バックエンド1プロセスの同時リクエスト数 | 20 | 1–200 件 | すぐに反映 | `AINA_APP_BACKEND_REQUESTS` |
| アプリのバックエンドの最長の順番待ち | 10 | 1–30 秒 | すぐに反映 | `AINA_APP_BACKEND_QUEUE_SECONDS` |
| アプリのバックエンドが応答を始めるまで | 30 | 1–300 秒 | 新しく開くものから反映 | `AINA_APP_BACKEND_ANSWER_SECONDS` |
| アプリのバックエンドの1つの応答の最長時間 | 5 | 1–60 分 | 新しく開くものから反映 | `AINA_APP_BACKEND_STREAM_MINUTES` |
| 応答後の処理（waitUntil）の最長時間 | 30 | 1–300 秒 | 新しく開くものから反映 | `AINA_APP_BACKEND_AFTER_SECONDS` |
| アプリのスケジュール実行1回の最長時間 | 5 | 1–60 分 | 新しく開くものから反映 | `AINA_APP_BACKEND_SCHEDULED_MINUTES` |
| バックエンド1プロセスが使えるCPU時間の累計 | 60 | 2–3600 秒 | 新しく開くものから反映 | `AINA_APP_BACKEND_CPU_SECONDS` |
| バックエンド1つのプロセスとスレッドの数 | 64 | 32–1000 個 | 新しく開くものから反映 | `AINA_APP_BACKEND_THREADS` |

**内部ネットワークとDNS**

| 項目 | 既定値 | 範囲 | 反映のタイミング | 環境変数 |
| --- | --- | --- | --- | --- |
| DNS | 空欄 | — | すぐに反映 | `AINA_DNS`、`AINA_BROWSER_DNS` |
| タイムゾーン | 空欄 | — | 次の起動から反映 | `TZ` |

**起動前にのみ設定可**

| 環境変数 | 説明 | 画面で変更できない理由 |
| --- | --- | --- |
| `AINA_DATA` | データフォルダの場所 | 設定自体がこのフォルダに保存されるため、先に場所がわかっている必要があります |
| `PORT`、`AINA_PORT` | ポート | コンテナの外側のポートはDockerが決めるため、プログラムからは変えられません |
| `PUID`、`PGID`、`UMASK` | ファイルの所有者と権限 | プログラムの起動前に切り替える必要があり、Aina、ブラウザ、ターミナルで揃えます |
| `AINA_MASTER_KEY_FILE`、`AINA_MASTER_KEY` | マスターキー | 保存したパスワード、キー、シークレットの復号に使うため、それらと同じ場所には置けません |
| `AINA_BROWSER_SOCKET`、`AINA_BROWSER_USERS`、`AINA_TERMINAL_SOCKET`、`AINA_TERMINAL_WORKSPACES`、`AINA_TERMINAL_RUNTIME`、`AINA_BACKEND_SOCKET`、`AINA_BACKEND_RUNTIME` | サービス間の接続場所 | コンテナ間で共有するため、composeで両方を一緒に変えます |
| `AINA_CHROMIUM` | Chromiumの場所 | 実行するプログラムの指定です。画面で変えられると、どのファイルでも実行できることになります |
| `AINA_BROWSER_ALLOW_PRIVATE`、`AINA_TERMINAL_ALLOW_PRIVATE`、`AINA_AUTOMATION_ALLOW_PRIVATE` | テスト用の例外アドレス | サーバー自身に接続できるため、テスト専用です。通常の内部アドレスは「内部ネットワークとDNS」で許可します |

<!-- /settings:doc -->

Composeが使うものは、ほかに3つあります。`COMPOSE_PROFILES`は起動するサービスを選び、`RENDER_NODE`と`RENDER_GID`はGPUのためのものです。[GPUアクセラレーション](browser.md#gpuアクセラレーション)を見てください。

外側のポートを変えるには、Composeなら`.env`の`AINA_PORT`を、`docker run`なら`-p`の左側の番号を変えます。`PORT`は変えないでください。このポートに直接接続しているときは、[URL](#ほかのデバイスから接続)のポートも一緒に変えてください。

### ファイルの所有者

`PUID`と`PGID`を設定するのは1か所だけです。Composeなら`.env`に書けば、Aina、ブラウザ、ターミナル、そのあいだのsocketがすべて従います。`docker run`なら`-e PUID=… -e PGID=…`を付けます。コンテナ1つの`aina-single`も同じです。

**自分の番号を調べるには**、ホストで`id <ユーザー名>`を実行します。`uid=`のあとが`PUID`、`gid=`のあとが`PGID`です。

**番号を変えるには**、`.env`を編集して`docker compose up -d`を実行します。起動するときに、Ainaが`/data`の所有者を変えます。自分で変えたり、ボリュームを削除したりする必要はありません。ファイルが多いと数分かかります。途中で中断しても、次の起動で続きから進みます。

**使えない番号**：`0`（root）と、19998〜59999です。後者はターミナルのプロジェクト用で、プロジェクトごとに1つのシステムユーザーになります。Ainaが同じ番号を使うと、そのプロジェクトが自分のものでないファイルを読めてしまいます。そのため、Ainaは理由を示して起動しません。

起動ログの最初の数行に、Ainaがどの番号で動くか、`/data`の現在の所有者、所有者を変更しているかどうかが出ます。

```
aina: ユーザー 99、グループ 100 で実行します（PUID、PGID）。UMASK は 022 です。
aina: /data の現在の所有者は 1000:1000 です。中の 1234 個のファイルやフォルダーを 99:100 に変更しています。ファイルが多いと数分かかります。中断しないでください。
aina: 所有者を変更しました。
```

所有者を変えられないときは起動せず、理由をログに出します。多くの場合、`/data`がネットワークドライブ（NFS、SMB）にあります。ローカルディスクに移してください。

**`UMASK`が影響しないもの**：データベース（`.db`、復元ポイントを含む）と`master.key`は、いつも所有者だけが読めます。ターミナルのコマンドは、いつも`077`を使います。

コンテナがrootで起動するのは、`/data`とsocketの所有者を`PUID:PGID`にするためだけです。そのあとそのユーザーに切り替えて、サーバーを動かします。サーバー自体はrootでは動かず、システムの権限も持たず、書き込めるのは`/data`とメモリ上の`/tmp`だけです。

`docker run --user 99:100`（Composeの`user:`）も使えますが、その場合`PUID`と`PGID`は無効になり、コンテナは所有者を変えません。そのユーザーが、はじめから`/data`に書き込める必要があります。ブラウザやターミナルのコンテナも使うときは、`user:`ではなく`PUID`と`PGID`を使ってください。そうしないと、Ainaから接続できません。

### リバースプロキシを使う

「設定 → URLとプロキシ」に、実際に入力するHTTPSのURL（例：`https://aina.example.com`）を加え、先頭に置きます。リバースプロキシは、`Host`ヘッダーをそのまま渡す必要があります。Ainaはこれで自分のURLへのリクエストかどうかを判断し、一覧になければ403を返します。`X-Forwarded-Host`は見ません。CaddyとTraefikは、はじめから`Host`を渡します。nginxでは`proxy_set_header Host $http_host;`を加えてください。ログインCookieを暗号化された接続だけに限るかどうかは、ブラウザが使っているURLだけで決まるので、`X-Forwarded-Proto`を渡す必要はありません。

次に、同じページの「リバースプロキシ」を設定し、手前に何があるかをAinaに伝えます。設定して初めて、`X-Forwarded-For`から接続元のアドレスを読み取ります。入力しているあいだ、Ainaから見たあなたのアドレスがページに出ます。自分のデバイスのアドレスになっていれば正解です。

- プロキシが1段だけ（Caddy、nginx、TraefikがAinaのすぐ手前にある）なら、`1`と入れます。
- プロキシのアドレスが固定なら、`172.18.0.0/16`や`10.0.0.2,10.0.0.3`のように並べます。Ainaは右から順にこれらを飛ばし、一覧にない最初のアドレスを使います。

プロキシは、`X-Forwarded-For`を上書きするか、後ろに追加する必要があります。クライアントが送ってきた値をそのまま渡すと、アドレスを偽装できてしまいます。

**段数を多くしすぎないでください**。1つ多いだけで、Ainaはクライアントが自分で書いたアドレスを信じてしまい、書き換え続けることでログイン回数の制限を逃れられます。

設定しないままプロキシのヘッダーが届くと、Ainaはログに一度だけ警告を出し、アドレスは不明として扱います。ログイン中のデバイスの一覧にアドレスは出ず、ログインの試行はアカウントとブラウザだけで数え、アドレスでは数えません。このとき、「1つのアドレスから多くのアカウントのパスワードを試す」ことへの制限は働きません。ほかの保護は変わりません。AIエージェントの接続申請も接続元を区別できず、全員で1つの枠を共有します。だれかが大量に送ると、ほかの人の申請も止まります。閲覧リンクや公開アプリのリンクで来た訪問者も1つの枠を共有するので、1人のせいで、ほかの訪問者全員が待つことがあります。

### Cloudflare

URLがCloudflareを経由するとき（プロキシでもTunnelでも）、AIエージェントなどのプログラムのリクエストは、Ainaに届く前に止められることがあります。よくあるのは次の2つです。

- [error 1010](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-1xxx-errors/error-1010/)と出る403：[Browser Integrity Check](https://developers.cloudflare.com/waf/tools/browser-integrity-check/)が、Pythonの既定のUser-Agentなど、リクエストのヘッダーを見て止めています。
- 応答に[`cf-mitigated: challenge`](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/)ヘッダーがある：Cloudflareがチャレンジを求めています。プログラムには通れません。

**1010のときは、プログラムが使うパスだけBrowser Integrity Checkをオフにします**。CloudflareのRulesで[Configuration Ruleを作成](https://developers.cloudflare.com/rules/configuration-rules/create-dashboard/)します（[無料プランでは10件まで](https://developers.cloudflare.com/rules/configuration-rules/)）。設定で[Browser Integrity Check](https://developers.cloudflare.com/rules/configuration-rules/settings/)をオフにし、条件に次を入れます。

```text
http.host eq "aina.example.com" and (
  http.request.uri.path eq "/mcp"
  or http.request.uri.path eq "/connect.md"
  or starts_with(http.request.uri.path, "/.well-known/")
  or starts_with(http.request.uri.path, "/oauth/")
  or http.request.uri.path eq "/api/connect"
  or http.request.uri.path eq "/api/connect/token"
  or starts_with(http.request.uri.path, "/api/files/get/")
  or starts_with(http.request.uri.path, "/api/files/put/")
  or starts_with(http.request.uri.path, "/api/exports/get/")
  or starts_with(http.request.uri.path, "/api/avatars/put/")
  or starts_with(http.request.uri.path, "/git/")
  or starts_with(http.request.uri.path, "/hooks/")
)
```

`aina.example.com`は、自分のURLのホスト名に変えてください。複数あるときはすべて並べ、1行目を`http.host in {"aina.example.com" "aina.example.org"} and (`にします。

`/connect.md`から`/api/connect/token`までのパスは、接続のときに使います。`/api/files/`、`/api/exports/`、`/api/avatars/put/`の4つは、AIエージェントがコマンドでアップロードやダウンロードをするURL、`/git/`は`git`、`/hooks/`はほかのサービスが呼び出すものです。どれもブラウザではありません。SCIMでアカウントを同期するなら、`/scim/`も加えてください。ほかのパスは今までどおりです。

その代わり、これらのパスでは、ヘッダーが怪しいリクエストやUser-Agentのないリクエストを、Cloudflareが止めなくなり、そのままAinaに届きます。Aina自身の確認は変わりません。`/mcp`と`/git/`にはトークンが必要で、アップロード、ダウンロード、webhookはURLの中の秘密で守られています。登録と接続申請は、もともとログインがいりません。登録してもサーバーには何も残らず、接続申請には回数の制限があります（上の「リバースプロキシ」を忘れずに設定してください。設定しないと、全員で1つの枠を共有します）。このルールが変えるのはこの1つの設定だけで、WAFとレート制限は今までどおり働きます。

**チャレンジを求められるときは**、何が求めているかを先に調べます（CloudflareのSecurity Eventsで確認できます）。

- Browser Integrity Checkは、User-Agentがないか標準的でないリクエストにも[チャレンジを出します](https://developers.cloudflare.com/waf/tools/browser-integrity-check/)。上のルールで解決します。
- [Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/bot-fight-mode/)（無料プラン）は、[一部のパスだけ外すことができません](https://developers.cloudflare.com/waf/feature-interoperability/)。Skipルールは効かず、Configuration Rulesにもこの設定はありません。ドメイン全体でオフにすることはできますが、単純なbotへのチャレンジがどこにも出なくなります。AIエージェントの接続元が固定のアドレスなら、[IP Accessルール](https://developers.cloudflare.com/waf/tools/ip-access-rules/)でそのアドレスを通す方法もあります。その代わり、そのアドレスからのリクエストは、すべてのパスでカスタムルール、レート制限、WAFのマネージドルールを通らなくなります。ほかの人と共有している送信元アドレスでは使わないでください。
- [Super Bot Fight Mode](https://developers.cloudflare.com/bots/get-started/super-bot-fight-mode/)（Pro以上）は、カスタムルールで上のパスだけ外せます。アクションにSkipを選び、[「All Super Bot Fight Mode rules」](https://developers.cloudflare.com/waf/custom-rules/skip/options/)にチェックを付けます。Tunnelを使うときは、「Definitely Automated」をAllowのままにしてください。そうしないと、Tunnel自身の接続が止められることがあります。
- [AIクローラーとエージェントのポリシー](https://developers.cloudflare.com/bots/additional-configurations/block-ai-bots/)でエージェントをブロックするようにしている場合、公式ドキュメントにはドメイン全体に適用されるとだけ書かれていて、パスを除外する方法は見つかりませんでした。AIエージェントが止められるときは、エージェントを許可に変えてください。AI Crawl Controlでクローラーをブロックしている場合は、WAFのカスタムルールなので、[パスの例外を追加できます](https://developers.cloudflare.com/ai-crawl-control/configuration/ai-crawl-control-with-waf/)。
- Under Attackモードは、同じConfiguration Ruleで[これらのパスだけオフにできます](https://developers.cloudflare.com/waf/tools/security-level/)。

この章は2026年12月の公式ドキュメントをもとに書いたもので、実際のCloudflareの環境では試していません。`git`と、さまざまなwebhookの送信元のリクエストが止められるかどうかも、確認していません。これらのパスを呼び出すのはプログラムなので、条件に入れてあります。

### アプリのURL

AIエージェントが作ったアプリは、AinaのURLの`/app/<名前>/`にあります。別のドメイン、DNS、証明書は必要ありません。リバースプロキシは`/app/`をそのまま渡し、応答ヘッダーの`Content-Security-Policy`と`Connection-Allowlist`も変えないでください。アプリがあなたのログインに触れられないのは、このヘッダーがあるからです。

リバースプロキシは、WebSocketも通す必要があります。ターミナル、ブラウザのリアルタイムの画面、開発中のアプリの自動更新が使います。CaddyとTraefikは、はじめから通します。nginxでは、`proxy_http_version 1.1;`、`proxy_set_header Upgrade $http_upgrade;`、`proxy_set_header Connection "upgrade";`を加えてください。加えなくても開発中のアプリは開けますが、保存するたびに自分で再読み込みする必要があります。

新しいブラウザを使ってください。Chrome、Edge、Safari 16.4以降です。ほかのブラウザは試していません。

公開したアプリを最初に開けるのは、オーナーと「開発」のロールの人だけです。プロジェクトのメンバーや、リンクを知っている人に見せるときは、オーナーがそのアプリの「開ける人」で変えます。リンクのランダムな文字列はURLに入っていて、リバースプロキシのアクセスログにも残ります。ほかの人にログを見せないでください。

### 外部サイトに接続するアプリ

アプリが接続できるのは、最初はAinaだけです。地図の画像を取得するサイトなど、ほかのサイトを申告したアプリは、公開されると接続できるようになり、自分が読めるデータとファイルをそこへ送れます。どのサイトが増えたかは、プロジェクトのオーナーへのお知らせに出ます。アプリの「詳細」の「接続」でどれでもオフにでき、そのあとのバージョンで勝手にオンに戻ることはありません。

- 接続は、アプリを開いたパソコンやスマホから直接行われ、サーバーを通りません。相手にはそのIPアドレスが見えます。
- アプリを開いた人がそのサイトにログインしていると、アプリがその人の名前でリクエストを送れることがあります。
- AIエージェントが自分のブラウザでアプリを試すときも、同じサイトに接続できます。その場合はサーバーが接続し、ログイン情報は一切送りません。
- サイトをオフにすると、新しく開いたページからは接続できなくなります。すでに開いているページは、次にデータを読み書きするときに再読み込みされ、それまでは接続できます。すぐに止めたいときは、ページを閉じてください。
- リンクで来た訪問者は、最初は外部サイトに接続できません。リンクを共有するときに、許可するサイトを1つずつ選べます。
- リバースプロキシが独自の`Content-Security-Policy`を加えていると、アプリはこれらのサイトに接続できません。

### UnraidなどのNAS

- `/data`は、`/mnt/cache/appdata/aina`のように、キャッシュドライブかプールの直接のパスからマウントしてください。`/mnt/user`は使わないでください。`/mnt/user`のFUSEファイルシステムでは、SQLiteのファイルロックに問題が起きることがあります。
- Composeを使うときは、マウントするパスを[`compose.override.yaml`](#変更はcomposeoverrideyamlに書く)に書きます。
- Unraidでは、`PUID`を`99`、`PGID`を`100`（`nobody`と`users`）にします。ほかのNASでは`id <ユーザー名>`で調べてください。たとえば、Synologyの最初のユーザーは、たいてい`1026`と`100`です。
- フォルダはローカルディスクに置いてください。SQLiteはネットワークドライブ（NFS、SMB）では安定して動きません。
- Unraidの画面からインストールするとき（Docker → Add Container）は、右上の「Advanced View」をオンにし、次の行を「Extra Parameters」に貼り付けます。Privilegedはオフのままにしてください。

  ```
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777
  ```

  Chromium入りの`aina-single`では、代わりに次の行を貼り付けます。先に、リポジトリの`deploy/browser-seccomp.json`を`/mnt/user/appdata/aina-deploy/`に置いてください。`seccomp=`のあとは、フルパスで書きます。

  ```
  --read-only --cap-drop ALL --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add SETGID --cap-add SETUID --security-opt no-new-privileges:true --tmpfs /tmp:mode=1777 --init --shm-size 1g --security-opt seccomp=/mnt/user/appdata/aina-deploy/browser-seccomp.json
  ```

  ポートと`/data`のパスは、同じページのほかの欄に入れます。`AINA_ORIGIN`、`AINA_LANGUAGE`、`PUID`、`PGID`、`UMASK`は、「Add another Path, Port, Variable, Label or Device」でVariableを1つずつ追加します。

### 子プロセスの分離

インポート、エクスポート、アプリのビルド、SQL、数式、ドキュメントのMarkdown、アイコン画像の変更、縮小画像とHEICの変換では、ほかの人が作った内容を処理します。Ainaはこれを別のプロセスで行い、そのプロセスは、内容を受け取る前に自分を閉じ込めます。ファイルは開けず、ネットワークにも接続できず、プログラムも起動できません。

起動するたびに、Ainaはこれを実際に試します。閉じ込められなければ、**これらの機能だけを停止し、ほかはいつもどおり動きます**。そのときは、ログに「インポート、エクスポート、…を停止しました」の行が原因とともに出ます。`docker compose logs aina | grep -E 'インポート、エクスポート|子プロセスが分離されているか'`で探してください。何も出なければ、問題ありません。

| ログに出る原因 | 直し方 |
|---|---|
| ホストのカーネルにseccompがない | カーネル3.17以降で、`CONFIG_SECCOMP_FILTER`が有効になっている必要があります。`zgrep CONFIG_SECCOMP_FILTER /proc/config.gz`で確認してください。Synologyの一部の機種にはありません。そうしたホストでは、Ainaを仮想マシンにインストールしてください |
| コンテナが、子プロセスに独自のseccomp制限を付けることを許可していない | `compose.yaml`から`aina`の独自の`seccomp=`の設定を外し、Docker標準のものを使ってください |
| 分離したあとも子プロセスができてしまうことがある、または制限の一覧を作れない | Ainaの不具合です。その行を添えてご報告ください |
| 子プロセスが分離されているかの確認に、応答がなかった | 多くの場合、マシンの負荷が高すぎるか、メモリが足りません。次に使う人がいるときに、もう一度確認します。何度も出るときは、ホストのメモリを確認してください |

`privileged`などの追加の権限は必要ありません。しくみと限界は[決定33](../../decisions/33-confined-children.md)（中国語）にあります。

### アプリのバックエンドに必要なカーネル

アプリのバックエンドはターミナルのコンテナで動き、使う人ごとのプロセスを互いに分離する必要があります。Ainaは起動するときに、カーネルにLandlockがあるかを調べて方法を選ぶので、設定はいりません。どちらの方法にも、`compose.yaml`のバックエンド用の18行が必要です。0.1からアップグレードするときは、[自分で追加してください](#composeyamlを更新)。

- **Landlockがある**（Linux 5.13以降で、有効になっている）：バックエンドが触れてよいファイルを、Landlockで1つずつ指定します。
- **Landlockがない**：イメージの中の、システムのプログラムだけがあるフォルダに、バックエンドを閉じ込めます。Linux 5.9以降が必要です。アプリのコードにできることが少し減ります。何が減るかは、AIエージェント向けの説明に書いてあります。

どちらの方法でも、防げるものは同じです。違いは[決定28](../../decisions/28-app-backend.md#核心沒有-landlock-時)（中国語）にあります。どちらも使えないときは、**バックエンドだけが動かず、ほかはいつもどおり動きます**。ホストで次を実行してください。

```sh
perl -e '$r=syscall(444,0,0,1); print $r>0 ? "landlock OK, ABI $r\n" : "landlock NO: $!\n"'
```

カーネルに、対応しているバージョンを尋ねるだけです。設定は何も変わりません。amd64でもarm64でも使えます。

| 表示 | すること |
|---|---|
| `landlock OK, ABI`と番号 | 何もいりません |
| `landlock NO: Function not implemented` | カーネルにLandlockが組み込まれていません。`uname -r`でバージョンを確認してください。5.9以降なら、何もいりません。それより古いときは、ホストのシステムを更新するか、新しいLinuxの仮想マシンにAinaをインストールしてください |
| `landlock NO: Operation not supported` | カーネルにLandlockはありますが、起動時に有効になっていません。バックエンドはこのままでも動くので、何もしなくてかまいません。Landlockを使いたいときは、起動パラメーター`lsm=`の一覧に`landlock`を加え、元からあるものはすべて残して再起動します。今の内容は`cat /sys/kernel/security/lsm`で確認できます |

これ以外のエラーのときは、バックエンドは動きません。2つ目の方法を使うのは、上の2つの答えのどちらかが返ったときだけです。NASのカーネルは古いことが多いので、インストールの前に確認してください。起動したあとは、管理者が「設定 → ターミナル」の「アプリのバックエンド」で、動いているか、動かない理由は何かを確認できます。ほかの人に何が見えるかは、[ターミナル](terminal.md#アプリのバックエンド)に書いてあります。

バックエンドと、すべてのプロジェクトのターミナルのコマンドは、ターミナルのコンテナのメモリ（`compose.yaml`の`mem_limit`、6 GB）を共有します。Ainaは約0.1秒ごとに使用量を確認し、上限を超えたものを止めますが、一瞬でメモリを使い切るものは止められません。そうなると、カーネルがまずバックエンドを、次にコマンドを強制終了するので、問題のないアプリのリクエストも1回失敗することがあります。次のリクエストでまた起動します。よく起きるときは、`mem_limit`を増やすか、「アプリのバックエンドの同時プロセス数」と「プロジェクトごとのメモリ」を減らしてください。

<a id="notifications"></a>

## スマートフォンとパソコンの通知

すべてのプロジェクトであなたの対応を待っていることは、サイドバーの「通知」ページにまとまっています。エラーと最近の変更もそこで見られます。

席を離れている間にあなたを待っていることがあると、Ainaは通知を出せます。承認待ち、AIエージェントからの手助けの依頼、AIエージェントが公開したアプリ、失敗した自動化です。通知を押すとその画面が開きます。通知には、この4つのどれかだけが書かれます。

「設定 → 通知」でオンにします。通知を受け取る端末ごとにオンにしてください。「テスト送信」で届くかどうかを確認できます。

- **HTTPSのURLが必要です。** 「設定 → URLとプロキシ」の一覧に、HTTPSのURLを入れてください。Ainaはこれを、送信元としてプッシュサービスに伝えます。Ainaもそのアドレスで開いてください。HTTPで開くと、ブラウザは通知を使えません。
- **iPhone と iPad：**先に Safariの共有ボタンで Ainaをホーム画面に追加し、そこから開いたAinaで通知をオンにします。
- **サーバーがインターネットに接続できる必要があります。** Ainaは通知を 1件ずつ、ブラウザーのプッシュサービス（Apple、Google、Mozilla、Microsoft）に HTTPS で直接送ります。`HTTP_PROXY` は使いません。LAN内だけで使っている NAS では、外への接続を許可してください。ネットワーク上のプロキシツールが DNSに独自のアドレスを返す場合は、「設定 → 内部ネットワークとDNS」で本当のDNSサーバーを指定してください。
- **サービス側に見えるもの：**内容は暗号化されています。見えるのは、送信した時刻、宛先の端末、Ainaのアドレスです。

端末でログアウトすると、その端末には通知が届かなくなります。もう一度ログインしたら、改めてオンにしてください。同じブラウザで別の人がログインしたときも、その端末でのあなたへの通知は止まります。

## アップグレード

配布イメージを使っているときは、`compose.yaml`のあるフォルダで実行します。

```sh
docker compose pull && docker compose up -d
```

ダウンロードするのは、変わったレイヤーだけです。コードだけが変わったバージョンなら、たいてい数MBで済みます。それぞれの場合の数字は[決定39](../../decisions/39-images.md)（中国語）にあります。`main`を使っているときは、新しいバージョンのたびに`aina`のコンテナが作り直されますが、`browser`と`terminal`が作り直されるのは、それ自身の中身が変わったときだけです。変わらなければ、開いているWebページと実行中のコマンドには影響しません。`AINA_TAG`を変えたとき（別のバージョンにするときも、古いものに戻すときも）は、3つとも作り直されます。

`main`は毎週月曜日に、その週のDebianとAlpineのパッケージ（Chromiumを含む）で公開し直されます。そのため、新しいバージョンがなくても、週に一度上の行を実行すればセキュリティ修正を受け取れます。バージョン番号のタグ（`1.2.3`など）は、公開したあとは変わりません。

いま動いているバージョンは「設定 → 情報」で確認できます。バージョンとコミットが表示されます。

[リリースノート](https://github.com/gnehs/Aina/releases)に`compose.yaml`が変わったと書いてあるときは、先に[compose.yamlを更新](#composeyamlを更新)してから、上の行を実行してください。

### compose.yamlを更新

このファイルを変えたことがなければ、インストールの手順2のとおりに取り出し直してください。自分で管理しているときは、リリースノートにある変更だけを加えます。

**0.1から0.2へ：アプリのバックエンド用の一時領域18行**。加えないと、アプリのバックエンドは動かず、「設定 → ターミナル」の「アプリのバックエンド」に理由が出ます。ほかはいつもどおり動きます。ターミナルのサービスを使っていなければ、不要です。

1. `terminal`サービスの`tmpfs:`を探します。元からある`/tmp`と`/run`の2行は残します。
2. 同じ一覧の最後に、次の18行を貼り付けます。字下げは、その2行と揃えてください。

   ```yaml
   - /usr/aina:size=256m,mode=0711
   - /usr/aina/tmp/1/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/2/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/3/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/4/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/5/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/6/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/7/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/8/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/9/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/10/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/11/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/12/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/13/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/14/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/15/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/16/own:size=64m,nr_inodes=10k,mode=0700
   - /usr/aina/tmp/17/own:size=64m,nr_inodes=10k,mode=0700
   ```

3. コンテナを作り直します。

   ```sh
   docker compose up -d
   ```

4. 1分待ってから、`docker compose logs terminal | grep 'backend program'`を実行します。最後の行が`backend program ready`なら完了です。`not offered`なら、そのあとに理由が出ます。

この18行はすべてメモリ上の一時領域で、256 MBが1つ、64 MBが17個です。使った分だけメモリを使い、コンテナの`mem_limit`に含まれます。ホストのフォルダはマウントせず、コンテナの権限も増えません。0.1に戻すときも、残しておいてかまいません。

**0.2が出る前の`main`を使っていて、`/run/aina-backend`で始まる18行を加えたことがあるとき**：それは古い場所で、その行だけではバックエンドは動きません。その18行を削除して上の18行に置き換え、手順3と4を行ってください。0.1からアップグレードするときはこの行がないので、探さなくてかまいません。

### ソースからビルドした場合のアップグレード

```sh
git pull
docker compose up -d --build
```

自分でビルドするイメージでは、システムのパッケージは`Dockerfile`の先頭にある2つの日付、`DEBIAN_SNAPSHOT`と`ALPINE_REFRESH`で固定されています。それより新しいセキュリティ修正が必要なときは、ビルドするときに今日の日付を渡します。

```sh
docker compose build --build-arg DEBIAN_SNAPSHOT=$(date -u +%Y%m%dT000000Z) --build-arg ALPINE_REFRESH=$(date -u +%F)
docker compose up -d
```

一度こうしたら、これからのアップグレードでもこの2行を使ってください。`up -d --build`に戻すと、また`Dockerfile`の日付が使われます。

### アップグレード前に今のバージョンを控える

配布イメージを使っているときは、アップグレードの前に次の行を実行します。`sha-0123456789ab-20261221`のような、あとで戻せるタグが出ます。

```sh
docker inspect -f 'sha-{{printf "%.12s" (index .Config.Labels "org.opencontainers.image.revision")}}-{{index .Config.Labels "io.github.aina.packages-date"}}' "$(docker compose ps -q aina)"
```

### データベースのアップグレードと、前のバージョンへの戻し方

起動時に適用するデータベースのアップグレード（migration）があると、サーバーはまず、変更するデータベースをそれぞれ`VACUUM INTO`でコピーしてから適用します。コピーは`/data/pre-migration/<時刻>-<名前>/`にあり、名前は`aina`、`<プロジェクトid>-data`、`<プロジェクトid>-log`のどれかです。データベースごとに新しい3件を残します。コピーに失敗すると、何もアップグレードせず、エラーを出して終了します。このバージョンの知らないアップグレードがデータベースにあるときや、適用済みのアップグレードのファイルが書き換えられているときは、理由を示して起動を拒否し、フォルダには触れません。

前のバージョンに戻すには、アップグレード前に控えたタグを`.env`の`AINA_TAG`に設定し（ソースからビルドしているなら、前のバージョンを`git checkout`し）、コンテナを止めます。新しいバージョンがデータベースをアップグレードしていなければ、そのまま前のバージョンを起動します（`docker compose pull && docker compose up -d`）。前のバージョンが、知らないアップグレードがあると言って起動を拒否するときは、`pre-migration/`から該当する`.db`を元の場所にコピーし（先にそこの`-wal`と`-shm`を削除します）、それから起動してください。**アップグレードのあとにそのデータベースに書いたものは、すべて失われます**。

## HTTPで使うときのリスク

Aina自体にHTTPSの機能はありません。HTTPだけで接続すると、内容、ログインリンク、ログインCookieが暗号化されずに流れ、同じネットワークの人に見えます。Cookieを暗号化された接続だけに限ることもできません。HTTPで使うのは、信頼できるLANの中か、VPNやTailscaleなどの暗号化されたトンネルの中だけにしてください。

パスキーにはHTTPSが必要です（`localhost`を除く）。そのため、HTTPのログインページで使えるのは、アカウント名とパスワードだけです。パスワードも、HTTPでは暗号化されずに流れます。これはHTTPそのものの制限で、パスワードでのログインの問題ではありません。

HTTPでは、Webページがクリップボードを読むことも、ブラウザが許可しません。スプレッドシートやブラウザの右クリックメニューの「貼り付け」では、ほかのソフトでコピーしたものを貼り付けられないことがあります。Ctrl+Vか⌘Vを使ってください。コピーには影響しません。AIエージェントが作ったアプリも、クリップボードや、HTTPSでしか使えない機能（`crypto.randomUUID`など）を使えません。

アカウントのメニューの「Ainaをインストール…」で、Ainaをホーム画面に追加し、独立したウィンドウで開けます。iPhoneとiPadでは、HTTPでも使えます。Androidでは、HTTPだとショートカットになるだけです。パソコンのChromeとEdgeでは、HTTPだとインストールできません。

公開したアプリでは、詳細の上部の「⋯」にある「ホーム画面に追加…」で、そのアプリだけを、専用のアイコンと名前でホーム画面に追加できます。HTTPS（または`localhost`）で開いていて、ChromeかEdgeの158以降なら、「このデバイスにインストール」ボタンが出ます。押すとアプリが開き、もう一度押せばインストールされます。Ainaをすでにインストールしていてもかまいません。このボタンがないChromeとEdgeでは、Ainaをインストールしているあいだ、アプリを追加でインストールできません。先にAinaを削除し、アプリを入れてから、Ainaを入れ直してください。

インターネットに公開するときは、HTTPSのあるリバースプロキシかトンネルの内側に置いてください。
