# Cloudflare Access role policy

Tokuzou ID を変更せず、Access が受け取った `role.admin` / `role.friend` の boolean クレームを外部評価する専用 Worker です。

Access の署名と有効期限を検証し、対象アカウント・Tokuzou ID プロバイダーのユーザーについて、いずれかのクレームが厳密に `true` の場合だけ許可します。文字列 `"true"`、未所属、欠落、不正な要求は許可しません。応答は専用秘密鍵で署名し、Access の要求 nonce をそのまま返します。トークン・メールアドレスはログに出しません。

```mermaid
flowchart LR
    ID[Tokuzou ID] -->|認証結果・ロール| A[Cloudflare Access]
    A -->|署名付きの判定依頼| W[判定用Worker]
    W -->|署名付きの許可・拒否| A
    A -->|許可されたユーザー| APP[保護アプリ]
```

## 構成

- Access IdP の OIDC Claims: `role.admin` と `role.friend`
- IdP の要求スコープ: `openid email profile roles`
- Allow ポリシーの Include: External Evaluation (`/evaluate` と `/keys`)
- 同ポリシーの Require: Tokuzou ID のログイン方法
- 追加のメール許可や Bypass は使用しません。

対象アカウントは `TOKUZOKU`、ポリシーは `for friend`、保護アプリは `友達向け` です。

- Evaluate URL: `https://tokuzou-access-role-policy.tokuzou.workers.dev/evaluate`
- Keys URL: `https://tokuzou-access-role-policy.tokuzou.workers.dev/keys`

```sh
node --test access/role-policy/worker.test.mjs
pnpm exec wrangler deploy --config access/role-policy/wrangler.jsonc --dry-run
pnpm exec wrangler deploy --config access/role-policy/wrangler.jsonc
```

署名秘密鍵は `SIGNING_PRIVATE_JWK` secret で管理します。初回デプロイでは管理済みの保護ファイルを `--secrets-file` に渡します。公開鍵は config の `PUBLIC_JWK` に保存します。鍵の更新時は公開鍵と秘密鍵を同じ Worker バージョンで更新してください。

ロール変更後は、Access が次に IdP 認証を行うまで古い所属が使われる場合があります。セッション内の即時反映は行いません。

## 検証済みの動作

- 本番 Access → 外部評価 Worker → 保護アプリの実ログインで、管理者のみ (`admin: true, friend: false`) と友達のみ (`admin: false, friend: true`) の両方が許可されることを確認済みです。
- 署名付き要求・応答を使う自動テスト12件で、OR 条件、未所属、クレーム欠落、文字列や数値の拒否、別 IdP / アカウント、期限切れ、不正署名、nonce の引き継ぎを確認しています。
- 本番の未署名・偽署名要求は拒否します。秘密鍵は公開鍵エンドポイントに含まれません。
- Tokuzou ID のコード・ロール設定・アプリ設定は、この対応では変更していません。

## 切り戻し

ポリシーの Include を、変更前の `OIDC Claims: role.admin = true` に戻します。Require の Tokuzou ID ログイン方法は保持します。Access IdP に追加した `role.friend` を外す場合は、他のポリシーで使用していないことを確認してください。Worker の鍵を先に削除すると外部評価が失敗するため、ポリシーの切り戻しを先に行います。

公式仕様: https://developers.cloudflare.com/cloudflare-one/access-controls/policies/external-evaluation/
