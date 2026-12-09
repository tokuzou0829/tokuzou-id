# Tokuzou ID

TanStack Start / Cloudflare Workers 上で動く、管理画面付きの OpenID Connect プロバイダーです。PostgreSQL は Neon、認証は Better Auth、スキーマは Drizzle、UI は shadcn/ui を使用した白黒基調のデザインです。

本番: [https://id.tokuzou.me](https://id.tokuzou.me)

## できること

- 登録済みのユーザーは、パスキーまたはメールで受け取る6桁のコードでログインできます。初回登録と紛失時の復旧にはメール確認とパスキー登録が必要です。
- 管理画面で招待制と公開登録を切り替え。回数・期限・付与ロールを指定した招待コード、メール招待の発行・取消・削除。
- Confidential / Public クライアントの作成・編集・停止・削除、client secret の再発行。
- Authorization Code + PKCE S256、ID token、UserInfo、更新トークンのローテーション、失効・イントロスペクション、RP-initiated logout。
- プロフィール、複数パスキー、セッション、アプリへの同意の管理。本人と権限を持つ管理担当者によるアカウント削除。
- R2 に保存するプロフィール画像・アプリアイコン（512×512）とアプリのバナー（1200×600）。
- パスキー登録時は認証器名を自動設定。登録後の名前変更も可能。
- カスタムロールの作成とアカウントへの複数ロールの割り当て。各ロールの権限を合算。日本語、ライト / ダーク、モバイル表示、キーボード操作。

## ローカル開発

Node.js 22.12 以降と pnpm 10 を使用します。

```sh
pnpm install
cp .dev.vars.example .dev.vars
cp .env.example .env
```

1. Neon で**開発専用ブランチ**を作成し、その接続 URL を `.dev.vars` と `.env` の `DATABASE_URL` に設定します。接続に SSL を使用してください。
2. `openssl rand -base64 48` などで作ったランダムな値を `.dev.vars` の `BETTER_AUTH_SECRET` に設定します。
3. `.dev.vars` の `BOOTSTRAP_ADMIN_EMAIL` に、自分が受信できるメールアドレスを設定します。ローカルの `AUTH_BASE_URL` は `http://localhost:3000`、`PASSKEY_RP_ID` は `localhost` のままにします。
4. DB スキーマを適用して起動します。

```sh
pnpm db:push
pnpm cf:typegen
pnpm dev
```

ブラウザーで [http://localhost:3000](http://localhost:3000) を開いてください。既定ではメールはローカルでシミュレートされ、メール内容を開発コンソールで確認できます。実際のメールは送信しません。

`.dev.vars` は Worker の実行時設定、`.env` は Drizzle CLI の接続設定です。両方とも Git の対象外です。スキーマの適用は CLI で行い、Worker 起動時には DDL を実行しません。

初期管理者用メールで `/register` から登録すると、メール確認・パスキー登録・プロフィール登録の完了時に一度だけ管理者を作成します。以降の管理者追加は「ユーザー」画面から行います。最初にアクセスした人に権限を付与する方式ではありません。

## Cloudflare Workers への配備

`production` は開発用とは別の Worker 環境です。Neon も本番専用ブランチを使用してください。

1. `wrangler.jsonc` の `env.production.vars` に本番の値を設定します。

| 設定                    | 用途                                                                             |
| ----------------------- | -------------------------------------------------------------------------------- |
| `AUTH_BASE_URL`         | `https://id.your-domain.com` のような固定の公開オリジン。OIDC の issuer にも使用 |
| `PASSKEY_RP_ID`         | 公開オリジンのホスト名（例：`id.your-domain.com`）                               |
| `R2_PUBLIC_URL`         | 公開済み R2 バケットのベース URL。末尾の `/` は不要                              |
| `EMAIL_FROM`            | Email Sending を有効にしたドメインの差出人アドレス                               |
| `BOOTSTRAP_ADMIN_EMAIL` | 初期管理者としてメール確認するアドレス                                           |

2. Cloudflare Workers Paid と Email Sending を有効にし、送信ドメインの DNS 認証を完了します。任意のユーザーへの OTP 配信には、受信メールの転送機能とは別の Email Sending が必要です。
3. Cloudflare にログインし、秘密情報を設定します。値は対話入力し、コマンドの引数やソースコードには書かないでください。

```sh
pnpm exec wrangler login
pnpm exec wrangler secret put DATABASE_URL --env production
pnpm exec wrangler secret put BETTER_AUTH_SECRET --env production
```

4. R2 バケットを作成し、Cloudflare Images の画像変換を利用できる状態にします。`wrangler.jsonc` の `env.production.r2_buckets` の名前に合わせてください。

```sh
pnpm exec wrangler r2 bucket create tokuzou-id-storage
pnpm exec wrangler r2 bucket dev-url enable tokuzou-id-storage
pnpm exec wrangler r2 bucket dev-url get tokuzou-id-storage
pnpm exec wrangler r2 bucket cors set tokuzou-id-storage --file r2-cors.jsonc
```

`ICONS` は `tokuzou-id-storage`、`IMAGES` は画像変換用の binding です。取得した R2 の公開 URL を `env.production.vars.R2_PUBLIC_URL` に設定します。画像は公開 URL の `avatars/`、`applications/`、`banners/` 以下に保存します。本番の設定は `https://pub-89d3b747252946a5b6b3297f842aa46b.r2.dev` です。[R2 の公開 URL](https://developers.cloudflare.com/r2/buckets/public-buckets/) はレート制限付きの開発向けエンドポイントです。Images の利用設定は [Images binding](https://developers.cloudflare.com/images/optimization/binding/) を参照してください。

5. 本番 Neon のスキーマを、接続先を確認したうえで `pnpm db:push` で初期適用します。`.env` を一時的に本番用にする場合は、完了後に開発ブランチへ戻してください。
6. ビルドとパッケージを検証し、配備します。

```sh
pnpm deploy:check
pnpm run deploy
```

7. Cloudflare で `AUTH_BASE_URL` と一致するカスタムドメインを Worker に接続し、Discovery URL と登録・ログインを確認します。

ログとトレースではリクエスト URL のクエリーを除外し、認可コードなどが記録されるのを防ぎます。

送信元は `no-reply@id.tokuzou.me` です。`EMAIL` binding の `allowed_sender_addresses` でもこのアドレスに制限します。`wrangler email sending enable id.tokuzou.me` で送信ドメインを有効にし、`wrangler email sending dns get id.tokuzou.me` で SPF・DKIM・DMARC のレコードを確認できます。

`build:production` は `CLOUDFLARE_ENV=production` をビルド時に選択します。配備先は生成された Wrangler 設定に記録されます。本番の issuer と RP ID は、パスキー発行前に固定してください。ドメインを変えると、既存のパスキーではその新しいドメインにログインできません。`BETTER_AUTH_SECRET` は暗号化された署名鍵などにも使うため、再配備のたびに変更しないでください。

## 接続アプリの設定

「アプリケーションの作成」権限を持つ人が、アプリ名と完全一致するコールバック URL を登録します。サーバーアプリは Confidential、ブラウザー SPA は Public を選びます。Secret は作成・再発行時の一度だけ表示します。Public client に secret はありません。

| 項目           | 値                                                |
| -------------- | ------------------------------------------------- |
| Issuer         | `AUTH_BASE_URL`                                   |
| Discovery      | `{issuer}/.well-known/openid-configuration`       |
| OAuth metadata | `{issuer}/.well-known/oauth-authorization-server` |
| Authorization  | `{issuer}/api/auth/oauth2/authorize`              |
| Token          | `{issuer}/api/auth/oauth2/token`                  |
| UserInfo       | `{issuer}/api/auth/oauth2/userinfo`               |
| JWKS           | `{issuer}/api/auth/jwks`                          |
| Scopes         | `openid profile email offline_access`             |
| Grant types    | `authorization_code`, `refresh_token`             |

すべてのクライアントで S256 PKCE を使用します。Confidential client の token endpoint 認証は `client_secret_basic`、Public client は `none` です。`state` と `nonce` の生成・検証も接続先の OIDC ライブラリで行ってください。`profile`・`email` の情報は UserInfo から取得します。`email` スコープが許可された場合は、Cloudflare Access などとの互換性のため、ID token にも `email` と `email_verified` を含めます。`claims` パラメーターによる個別要求にも対応します。

リダイレクト URI とログアウト後の URI には原則 HTTPS を使用します。本番を含むすべての環境で、`localhost`、ループバック（`127.0.0.0/8`、`::1`）、プライベート IP（`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`fc00::/7`）に限り HTTP も登録できます。例として `http://localhost:3000/auth/callback` や `http://192.168.1.10:3000/auth/callback` が使えます。HTTP は通信が暗号化されないため、信頼できる開発環境でのみ使用してください。ログアウトのエンドポイントは Discovery に記載されます。

招待・公開登録・復旧を挟んでも署名付き認可リクエストを保持します。登録完了後は、パスキーまたはメールコードでログインして連携アプリの認可を続けられます。動的クライアント登録、パスワード認証、SNS ログイン、複数組織、機械間 grant は無効です。

### メール claim の個別要求

認可エンドポイントへの `claims` パラメーターに、以下の JSON を URL エンコードして渡すと、ID token の `email` と `email_verified` を個別に要求できます。`scope=openid` だけでも要求でき、`email` スコープは自動追加しません。

```json
{
  "id_token": {
    "email": null,
    "email_verified": { "essential": true }
  }
}
```

`claims.id_token` で対応するユーザー情報は `email` と `email_verified` です。片方だけの要求では、その claim だけを返します。`claims.userinfo` に指定した情報は UserInfo に返し、返却先を混ぜません。ただし `email` スコープも許可した場合は、前述の互換性対応で両方の返却先にメール情報を含めます。未知の ID token claim は無視します。`value` / `values` による値の絞り込みは行いません。`email_verified` は保存済みのメール確認状況を返し、`essential` の指定で値を書き換えることはありません。

メール claim の要求は同意画面にも表示し、既存の同意に追加する場合は再同意を求めます。許可された ID token の claim 名を保存し、更新トークンのローテーション後も保持します。要求も同意もないメール情報は返しません。標準の要求形式は [OIDC Core §5.5](https://openid.net/specs/openid-connect-core-1_0.html#ClaimsParameter) を参照してください。

Better Auth 1.7.25 の ID token claim 処理は `patches/@better-auth__oauth-provider@1.7.25.patch` で補完しています。`pnpm install` 時に適用されます。バージョン更新時は、上流の対応状況を確認し、個別要求・同意・トークン更新のテストを通してください。

この機能を既存環境に反映する前に、対象 DB に `pnpm db:push` でスキーマを適用してください。`oauth_consent` と `oauth_refresh_token` に nullable の `requested_id_token_claims` 列を追加します。接続先は `.env` の `DATABASE_URL` で選択します。

### Cloudflare Access への接続

Tokuzou ID で Confidential クライアントを作成し、コールバック URL に `https://<your-team-name>.cloudflareaccess.com/cdn-cgi/access/callback` を登録します。Cloudflare One の「Integrations → Identity providers」で OpenID Connect を追加し、作成した client ID と client secret、および以下を設定してください。

| Cloudflare 側の項目 | 本番の設定値                                      |
| ------------------- | ------------------------------------------------- |
| Auth URL            | `https://id.tokuzou.me/api/auth/oauth2/authorize` |
| Token URL           | `https://id.tokuzou.me/api/auth/oauth2/token`     |
| Certificate URL     | `https://id.tokuzou.me/api/auth/jwks`             |
| PKCE                | 有効（S256）                                      |
| Email claim name    | `email`                                           |

要求スコープには `openid email profile` を含めます。API で設定する場合のフィールドは `config.scopes` です。Access は ID token 内のメール claim を参照するため、UserInfo だけにメールを返す構成では「User email was not returned」などのエラーになります。修正を配備した後、Identity providers の「Test」から再ログインして確認してください。項目の詳細は [Cloudflare の Generic OIDC ドキュメント](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/generic-oidc/)を参照してください。

## アプリの利用制限とロールクレーム

アプリケーションの追加・編集画面で、「利用できるユーザー」と「クレームとして公開するロール」を別々に設定できます。利用条件は「全ユーザー」または「指定したロールのいずれかを持つユーザー」です。管理者も利用条件に従います。アプリを管理する権限と、そのアプリに OIDC でログインする権限は別です。

公開するロールを選択したアプリでは、接続先から `scope=openid roles` を要求し、利用者が同意すると、ID token と UserInfo に以下のようなクレームを返します。

```json
{
  "role.member": true,
  "role.editor": false
}
```

`role.<ロールID>` はドットを含む一つのキーです。値は JSON の boolean で、割り当てられている場合は `true`、公開対象だが未所属の場合は `false` です。公開対象外のキーは省略します。`admin` の所属によって他のロールを `true` に補完することはありません。接続先は、署名・issuer・audience などの通常の検証後に `claims["role.editor"] === true` で判定します。ID token を API のアクセストークンとして使わないでください。

`roles` スコープがない場合、`claims` パラメーターで個別に要求してもロール情報は返しません。公開ロールが設定されていないアプリでは `roles` スコープを要求できません。スコープを許可しても、アプリの利用条件を満たさないユーザーには認可しません。ID token は発行時、UserInfo は取得時の所属を参照します。

アプリ作成 API `/api/admin/client` と更新 API `/api/admin/client/update` では次を指定します。取得は `/api/admin/overview` の `clients` に同じフィールドを返します。

```json
{
  "allowedRoleIds": ["member", "editor"],
  "exposedRoleIds": ["member", "editor", "admin"]
}
```

`allowedRoleIds: null` は全ユーザー許可、空配列は不可です。`exposedRoleIds: []` は公開なしです。それぞれ最大50個で、重複は除きます。作成時の省略値は `null` と `[]`、更新時に省略した項目は現在の設定を保持します。編集権限は既存のアプリ管理権限に従います。

認可・同意・コード発行・コード交換・トークン更新で利用条件を検証します。不許可の場合は「このアプリにアクセスできません」と表示し、利用者が「元のアプリに戻る」を押すと、検証済みのコールバックへ `access_denied` と元の `state` を返します。同意画面の表示中に権限がなくなった場合も同じ画面に移ります。画面を表示しない `prompt=none` の要求は直接 `access_denied` を返します。コード交換・更新時の不許可は引き続き `invalid_grant` です。アプリの利用・公開ロール設定を変更すると、そのアプリの保存済みアクセストークン・更新トークン・同意・未使用の認可コードを失効させ、再同意を求めます。ユーザーのロール変更時も既存の失効処理を適用します。発行済み ID token と接続先のセッションは、接続先での再認証や有効期限まで古い判定が残る場合があります。

割り当ては `identity_application_allowed_role` と `identity_application_exposed_role` に保存します。既存環境にはコードの配備前に `pnpm db:push` で二つのテーブルを追加してください。既存アプリは「全ユーザー許可・ロール公開なし」で、データの引き継ぎ処理は不要です。設定で使用中のロールは削除できず、アプリを削除すると関連設定も削除します。

Cloudflare Access では、IdP の要求スコープに `roles` を追加し、利用する `role.<ID>` を OIDC Claims に登録します。Access 用に一つの OIDC クライアントを共有する場合、Tokuzou ID の利用条件はそのクライアント全体に適用します。個々の保護アプリの条件は Access の OIDC Claim 条件で設定してください。ドット付きキーと boolean 値の条件比較は Cloudflare Access での実機互換性が未確認です。IdP の Test の `oidc_fields` と、所属・未所属それぞれの実際の許可／拒否を確認してから利用してください。[Cloudflare のカスタムクレーム設定](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/generic-oidc/#custom-oidc-claims)を参照してください。

## 復旧・管理操作の動作

- OTP は6桁・5分有効・3回までの試行で、ハッシュ化して DB に保存します。送信はメールアドレスと IP 単位で制限します。
- 登録・復旧用のメール確認は10分のセットアップセッションを発行します。登録済みユーザーがログイン用のメールコードを使うと、7日間のセッションを発行します。本人のプロフィール編集、他端末のログアウト、アプリの連携解除が可能です。管理画面と管理 API、パスキーの追加・変更・削除、退会にはパスキーでのログインが必要です。
- 復旧用の新しいパスキー登録が成功するまでは、既存のパスキーを保持します。完了時に旧パスキー・全セッション・アクセス／更新トークンを削除し、再ログインを要求します。
- 招待コードは利用上限（無制限も指定可）、有効期限（1〜365日、既定7日）、付与ロール、任意のメール制限を設定できます。メール制限付きコードは1回限りです。通常のメール招待も7日・1回限りで利用できます。登録確定時にも取消・期限・残り回数・登録方式を検証します。
- 最後のパスキーの削除と、最後の有効な管理者の停止・降格・削除は、DB トランザクションで防ぎます。
- アカウント削除ではパスキー・全セッション・保存済みのアクセス／更新トークン・同意・登録／復旧フロー・プロフィール画像を削除します。作成したアプリは作成者なしで残り、全体の管理権限を持つ管理者が管理できます。初期管理者の作成済み状態と監査記録は保持します。
- 招待は状態にかかわらず削除できます。関連する登録フローと利用履歴も削除し、進行中の登録を終了します。登録済みのアカウントや付与済みロールには影響しません。
- 新規・追加・復旧時のパスキー名は、登録検証後の AAGUID から設定します。識別子が非公開・未知の場合は「パスキー」とし、ブラウザー名や端末名から推測しません。登録後は利用者が名前を変更できます。
- アプリ停止・ユーザー停止・連携解除は関連する保存済み OAuth トークンも失効させます。署名済み ID token 自体は検証先で有効期限まで検証可能です。
- 署名鍵は PostgreSQL に暗号化して保存し、30日間隔でローテーションします。Cookie キャッシュは無効にし、停止や失効を DB で確認します。

## アプリの紹介と「みつける」

アプリの追加・編集画面で説明、公開URL、バナー画像を登録できます。公開URLには利用者が開くページの HTTP または HTTPS の URL を指定します。認可画面には登録した紹介情報を表示します。

「みつけるで公開」をオンにすると、ログイン後の「みつける」に掲載されます。初期状態はオフです。停止中のアプリは非表示になり、利用ロールを指定したアプリは対象のユーザーだけが一覧で見つけられます。

トップページでは、掲載中のアプリのうち利用ロールを制限していないものを、名前順に最大3件紹介します。紹介はログイン前でも閲覧できます。

既存環境への配備前に、対象 DB に `pnpm db:push` で `identity_application_profile` テーブルを追加してください。既存アプリは個別に公開を有効にできます。

## アイコンとバナー画像

初回登録のプロフィール画面と「アカウント → プロフィール」からプロフィール画像を設定できます。アプリの追加・編集画面でもアイコンを設定できます。本人のプロフィールと、編集権限を持つアプリだけ変更できます。画像の選択後にフォームを保存すると反映されます。R2 は GET / HEAD のみをすべてのオリジンに許可し、アップロードと削除は Worker の認証済み API から行います。

JPEG・PNG・WebP・GIF・AVIF の10MB以内の画像を受け付けます。サーバーで画像を検証し、Cloudflare Images binding で中央を切り抜き、アイコンは512×512、バナーは1200×600の静止 JPEG に変換します。アップロードされた原本は保存せず、変換後の画像だけを R2 に保存します。プロフィール画像は OIDC の `profile` スコープを許可した接続先の UserInfo に `picture` として返します。アプリアイコンは一覧・連携アプリ・OAuth 同意画面に表示します。

R2 のキーはリソースごとのハッシュとランダムなバージョン ID で作成します。画像 URL はログインなしで取得できるため、公開できる画像を使用してください。本番では R2 の公開 URL から直接配信し、JPEG の Content-Type と1時間の Cache-Control をオブジェクトに設定します。`R2_PUBLIC_URL` がないローカル開発では `/api/icons/*` から配信し、nosniff と ETag にも対応します。差し替え・削除は DB 更新の確定後に旧オブジェクトを削除し、DB 更新が失敗した場合は新オブジェクトを削除します。既にブラウザーなどに保存された画像キャッシュは最大1時間残る場合があります。

`pnpm dev` では R2 と Images をローカルでシミュレートします。R2 データは `.wrangler/state/` の開発用バケットに保存され、リモートの本番バケットは使いません。テストは永続化しない独立した R2 とローカル画像変換を使い、開発用の保存データには触れません。画像 URL は既存の `user.image` と `oauth_client.icon` に保存するため、この機能のための追加スキーマ変更はありません。

## パスキーの認証器名

表示名の対応表は `src/server/data/passkey-authenticator-names.json` に同梱しています。[FIDO Convenience Metadata Service](https://c-mds.fidoalliance.org/) の名前を優先し、移行中の認証器向けに [コミュニティ一覧](https://github.com/passkeydeveloper/passkey-authenticator-aaguids) の固定スナップショットも保持します。認証処理中に外部への名前問い合わせは行いません。この対応表は表示専用で、認証器の信頼性やアクセス権限の判断には使用しません。

名前の対応表は月に一度程度、`pnpm passkey-names:update` で更新してビルドできます（24時間以内の繰り返し取得は避けてください）。既存パスキーの名前と、利用者が編集した名前は保持します。

## 招待コードとロール

「招待」からコードを作成し、表示されたコードまたは登録リンクを共有します。コードは読み違えやすい `0`・`1`・`I`・`O` を除いた英数字8桁（`XXXX-XXXX`）です。暗号学的乱数で生成し、衝突時は再生成します。小文字・ハイフンなし・空白入りでも入力できます。コードは作成時に一度だけ表示し、DB にはハッシュを保存します。既存の長いコードも引き続き利用できます。URL パラメーターは `/register?invite=招待コード` です。共有リンクでは、メールアドレスを入力した後にコードを自動検証します。

登録の順序は「メールアドレス → 必要な場合のみ招待コード → メール OTP 確認 → パスキー登録 → プロフィール登録」です。メール招待がある場合、公開登録の場合、初期管理者の場合は招待コード入力を省略します。パスキー登録後に再読み込みしてもプロフィール登録から再開でき、プロフィール登録後はログイン画面に戻ります。

使用回数は OTP の送信時には消費せず、プロフィール登録まで完了した時点でトランザクション内で加算します。最後の1回に複数人が同時登録しても上限を超えません。コードで指定したロールを登録完了時に付与し、ブラウザーからのロール指定は受け付けません。

管理者は「ロール」で名前・ID・権限を定義し、「ユーザー」から既存アカウントにも複数選択で割り当てられます。ユーザーと招待には1〜50個のロールを指定でき、重複は除きます。権限は各ロールの権限の和集合で、いずれかに `admin` があれば管理者として扱います。最後の有効な管理者の停止・削除・管理者ロールの取り外しは防ぎます。ロールまたは権限が変わると、対象アカウントのセッションと保存済み OAuth トークンを失効させます。

割り当ては `identity_user_role(user_id, role_id)` と `identity_invitation_role(invitation_id, role_id)` に保存し、複合主キーと外部キーで整合性を保ちます。権限判定はこの関連テーブルを参照します。Better Auth の管理プラグインとの連携のため、`user.role` にも同じロールをカンマ区切りで同期します。`invitation.role_id` は既存環境の移行中に旧版と併存できるよう、先頭ロールを保持します。API のユーザー・招待の割り当ては `roleIds` 配列です。

「アプリケーションの作成」は新規作成と自分が作成したアプリの編集・停止・削除・secret 再発行を許可します。「すべてのアプリケーションの閲覧」は全件の閲覧だけを許可し、「すべてのアプリケーションの管理」は他人が作成したアプリも管理できます。全件管理と新規作成は別の権限です。管理者にはすべての権限があります。

一覧のタブで「すべてのアプリケーション」と「自分が作成したアプリケーション」を切り替えます。全件閲覧・管理権限がない場合は自分のアプリだけ表示します。作成者はサーバーで記録し、変更は受け付けません。クライアント作成は `/api/admin/client` を使い、Better Auth の汎用作成 API は無効にしています。Better Auth の管理操作でも同じロールと所有者を検証します。

ロールの作成・変更・割り当ては管理者専用です。招待管理を委任されたユーザーが作成できるのは一般ユーザー向けの招待だけです。管理者と一般の標準ロールは変更・削除できず、ユーザーや招待に使用中のカスタムロールも削除できません。

`pnpm db:push` は標準ロールの準備、スキーマ更新、アプリ作成者の復元、既存ロール割り当ての引き継ぎを実行します。複数ロール対応のコードを既存環境に配備する前に、接続先を確認して `pnpm db:backfill-roles` を実行してください。関連テーブルの追加と既存ユーザー・招待のロールの引き継ぎをトランザクションで行い、繰り返し実行できます。既存アプリの作成者は `client.created` の監査イベントから復元し、特定できないものは全件管理権限を持つ人が管理します。既存アカウントやアプリの登録は保持します。

## テスト

開発サーバーを動かしたままブラウザーテストを実行する場合は、`IDENTITY_TEST_PORT=3001 pnpm test:e2e` のように別のポートを指定できます。

```sh
pnpm exec playwright install chromium
pnpm typecheck
pnpm test
pnpm test:workers
pnpm test:e2e
pnpm deploy:check
```

`pnpm check` でも上記の検証を順に実行できます。ブラウザーの事前インストールは必要です。

- `test`：PGlite の実際の PostgreSQL エンジンで、登録制御、OTP、復旧、権限、同時削除、OIDC の code/token/UserInfo/refresh/revoke と JWT 署名を検証します。
- `test:workers`：workerd 上でアプリを実行し、ローカル Neon 互換 WebSocket プロキシを通して実際の PostgreSQL プロトコルと暗号処理を確認します。
- `test:e2e`：Workers 上のフロントエンドと、ローカル PostgreSQL・メールボックスを使います。Chromium の仮想 WebAuthn 認証器で登録・ログイン、管理操作、署名付き OIDC 同意、ライト／ダーク・モバイル表示を確認します。

テストは本番の Neon やメール配信を使いません。テスト用サービスは loopback の 4443 / 4444 / 4445、ブラウザー用サーバーは 3000 を使います。通常の開発サーバーと並行して E2E を実行する場合は、`IDENTITY_TEST_PORT` でブラウザー用サーバーを別ポートにし、4443 / 4444 / 4445 を空けてください。Worker テストと E2E は同じ fixture を初期化するため、並列実行しないでください。実際の Neon 接続・送信ドメイン・配達は配備後に確認してください。

## 主な構成

```text
src/routes/           TanStack のページと API ルート
src/components/       白黒テーマの画面、shadcn/ui 部品
src/lib/              API 契約、ブラウザー側認証クライアント
src/server/auth.ts    Better Auth と OIDC の設定・権限制御
src/server/identity.ts 登録・復旧・失効のトランザクション
src/server/api.ts     管理・アカウント・登録 API
src/server/db/        Drizzle スキーマとリクエスト単位の Neon 接続
tests/                PostgreSQL / Workers / WebAuthn / OIDC の検証
```

アプリの認証 API を GET/POST で直接マウントし、Cookie を明示的に返します。Server Function 経由の Cookie 転送には依存しません。通常の開発・配備には、テスト用プロキシは一切含まれません。

参考：[TanStack Start on Workers](https://developers.cloudflare.com/workers/framework-guides/web-apps/tanstack-start/)、[Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider)、[Cloudflare Email Sending](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/)、[Neon serverless driver](https://neon.com/docs/serverless/serverless-driver)。
