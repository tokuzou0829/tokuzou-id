import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Fingerprint, ImagePlus, IdCard, KeyRound, Mail, RefreshCw, UserRound } from 'lucide-react'
import { iconMutationBody } from '@/lib/icons'
import { IconPicker } from './icon-picker'
import { ResourceIcon } from './resource-icon'
import { ApplicationArtwork } from './application-artwork'
import { ApplicationLink } from './application-link'
import { authClient } from '@/lib/auth-client'
import { action, api, ApiError } from '@/lib/api-client'
import {
  ApplicationProfileSchema,
  type ApplicationProfile,
  type FlowPurpose,
  StartFlowResultSchema,
  VerifyFlowResultSchema,
  ViewerSchema,
} from '@/lib/contracts'
import { useResource } from '@/lib/use-resource'
import { useHydrated } from '@/lib/use-hydrated'
import { getConsentPermissions } from '@/lib/oidc-claims'
import { AuthFrame, Notice, PendingIcon } from './common'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'

const withQuery = (path: string) => `${path}${window.location.search}`
const authError = (reason: unknown) =>
  reason instanceof Error ? reason.message : '処理に失敗しました。'

export const SignIn = () => {
  const hydrated = useHydrated()
  const supportsPasskey =
    hydrated &&
    window.isSecureContext &&
    typeof window.PublicKeyCredential === 'function' &&
    typeof navigator.credentials?.get === 'function'
  const [useEmail, setUseEmail] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const signIn = async () => {
    setPending(true)
    setError('')
    try {
      const result = await authClient.signIn.passkey()
      if (result.error) throw new Error('パスキーで認証できませんでした。')
      if (!new URLSearchParams(location.search).has('sig')) location.assign('/dashboard')
    } catch (reason) {
      setError(authError(reason))
      setPending(false)
    }
  }
  if (useEmail)
    return (
      <EmailFlow
        purpose="login"
        onUsePasskey={
          supportsPasskey
            ? () => {
                setUseEmail(false)
                setError('')
              }
            : undefined
        }
      />
    )
  return (
    <AuthFrame>
      <h1 className="page-heading mb-8">ログイン</h1>
      {error && (
        <Notice error className="mb-6">
          {error}
        </Notice>
      )}
      {!hydrated ? (
        <div role="status" aria-label="ログイン方法を確認中">
          <PendingIcon />
        </div>
      ) : supportsPasskey ? (
        <Button className="h-11 w-full" disabled={pending} onClick={() => void signIn()}>
          {pending ? <PendingIcon /> : <Fingerprint />}パスキーでログイン
        </Button>
      ) : (
        <Button className="h-11 w-full" onClick={() => setUseEmail(true)}>
          <Mail />
          メールでログイン
        </Button>
      )}
      <AccountLinks
        onEmailLogin={supportsPasskey ? () => setUseEmail(true) : undefined}
        pending={pending}
      />
    </AuthFrame>
  )
}

const AccountLinks = ({
  onEmailLogin,
  pending,
}: {
  onEmailLogin?: () => void
  pending?: boolean
}) => (
  <div className="mt-6 grid gap-4 text-sm">
    <a
      href="/register"
      onClick={(e) => {
        e.preventDefault()
        location.assign(withQuery('/register'))
      }}
    >
      アカウント登録
    </a>
    <details className="text-muted-foreground">
      <summary className="w-fit cursor-pointer">ログインに困っていますか？</summary>
      <div className="mt-2 grid justify-items-start gap-1 border-l pl-4">
        <a
          href="/recover"
          className="py-2 hover:underline"
          onClick={(e) => {
            e.preventDefault()
            location.assign(withQuery('/recover'))
          }}
        >
          アカウントの復旧
        </a>
        {onEmailLogin && (
          <button
            type="button"
            className="cursor-pointer py-2 hover:underline disabled:opacity-50"
            disabled={pending}
            onClick={onEmailLogin}
          >
            一時的にメールでログイン
          </button>
        )}
      </div>
    </details>
  </div>
)

export const EmailFlow = ({
  purpose,
  onUsePasskey,
}: {
  purpose: FlowPurpose
  onUsePasskey?: () => void
}) => {
  const hydrated = useHydrated()
  const [step, setStep] = useState<'email' | 'invite' | 'otp'>('email')
  const [email, setEmail] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [notice, setNotice] = useState('')
  const otpField = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    setInviteCode(new URLSearchParams(location.search).get('invite') ?? '')
  }, [])
  const sendCode = async (address: string) => {
    const result = await api('/identity/start', StartFlowResultSchema, {
      email: address,
      purpose,
      ...(purpose === 'register' && inviteCode.trim() ? { inviteCode } : {}),
    })
    setStep(result.next)
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    setNotice('')
    try {
      if (step !== 'otp') {
        const address = step === 'email' ? String(fields.get('email')).trim().toLowerCase() : email
        setEmail(address)
        await sendCode(address)
      } else {
        const result = await api('/identity/verify', VerifyFlowResultSchema, {
          otp: fields.get('otp'),
          purpose,
          ...(purpose === 'login' && new URLSearchParams(location.search).has('sig')
            ? { oauth_query: location.search.slice(1) }
            : {}),
        })
        location.assign(
          purpose === 'login' ? (result.redirectTo ?? '/dashboard') : withQuery('/enroll'),
        )
      }
    } catch (reason) {
      if (
        purpose === 'register' &&
        step === 'email' &&
        inviteCode.trim() &&
        reason instanceof ApiError &&
        reason.status === 400
      )
        setStep('invite')
      setError(authError(reason))
    } finally {
      setPending(false)
    }
  }
  const resend = async () => {
    setPending(true)
    setError('')
    setNotice('')
    try {
      await sendCode(email)
      if (otpField.current) otpField.current.value = ''
      setNotice('確認コードを再送しました。')
    } catch (reason) {
      setError(authError(reason))
    } finally {
      setPending(false)
    }
  }
  return (
    <AuthFrame>
      <h1 className="page-heading mb-8">
        {step === 'otp'
          ? '確認コード'
          : step === 'invite'
            ? '招待コード'
            : purpose === 'register'
              ? 'アカウント登録'
              : purpose === 'login'
                ? 'メールアドレスでログイン'
                : 'アカウントを復旧'}
      </h1>
      {error && (
        <Notice error className="mb-6">
          {error}
        </Notice>
      )}
      {notice && <Notice className="mb-6">{notice}</Notice>}
      <form
        key={step}
        className="grid gap-5"
        onSubmit={(e) => {
          void submit(e)
        }}
      >
        {step === 'email' ? (
          <div className="field">
            <Label htmlFor="identity-email">メールアドレス</Label>
            <Input
              id="identity-email"
              name="email"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              defaultValue={email}
              disabled={pending}
              required
            />
          </div>
        ) : step === 'invite' ? (
          <>
            <div className="text-sm break-all">{email}</div>
            <div className="field">
              <Label htmlFor="invite-code">招待コード</Label>
              <Input
                id="invite-code"
                autoComplete="off"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                disabled={pending}
                maxLength={80}
                required
                autoFocus
              />
            </div>
          </>
        ) : (
          <>
            <div className="text-sm break-all">{email}</div>
            <div className="field">
              <Label htmlFor="identity-otp">確認コード</Label>
              <Input
                id="identity-otp"
                name="otp"
                ref={otpField}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                placeholder="000000"
                className="h-12 text-center text-lg tracking-[0.4em]"
                disabled={!hydrated || pending}
                required
                autoFocus
              />
            </div>
          </>
        )}
        <Button type="submit" className="h-11" disabled={pending || !hydrated}>
          {pending && <PendingIcon />}
          {step === 'otp'
            ? purpose === 'login'
              ? 'ログイン'
              : 'メールアドレスを確認'
            : step === 'email' && purpose === 'register'
              ? '続ける'
              : '確認コードを送信'}
        </Button>
      </form>
      {step === 'otp' && (
        <Button
          variant="ghost"
          className="mt-3 w-full"
          disabled={pending}
          onClick={() => void resend()}
        >
          確認コードを再送
        </Button>
      )}
      {(step === 'invite' || step === 'otp') && (
        <Button
          variant="ghost"
          className="mt-3 w-full"
          disabled={pending}
          onClick={() => {
            setStep('email')
            if (step === 'invite') setInviteCode('')
            setError('')
            setNotice('')
          }}
        >
          メールアドレスを変更
        </Button>
      )}
      {purpose === 'login' ? (
        <>
          {onUsePasskey && (
            <Button
              variant="ghost"
              className="mt-3 w-full"
              disabled={pending}
              onClick={onUsePasskey}
            >
              <Fingerprint />
              パスキーでログインに戻る
            </Button>
          )}
          <AccountLinks />
        </>
      ) : (
        <a
          href="/sign-in"
          className="mt-6 block text-sm text-muted-foreground"
          onClick={(e) => {
            e.preventDefault()
            location.assign(withQuery('/sign-in'))
          }}
        >
          ログインに戻る
        </a>
      )}
    </AuthFrame>
  )
}

export const Enroll = () => {
  const viewer = useResource('/me', ViewerSchema)
  const [name, setName] = useState('')
  const [icon, setIcon] = useState<File | null | undefined>(undefined)
  const [registered, setRegistered] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const enrollment = viewer.data?.enrollment
  const keyReady = registered || enrollment?.passkeyRegistered === true
  const profile = enrollment?.purpose === 'register' && keyReady
  const complete = async (displayName: string) => {
    await action(
      '/identity/finish',
      iconMutationBody(
        { name: displayName },
        enrollment?.purpose === 'register' ? icon : undefined,
      ),
    )
    await authClient.signOut()
    location.assign(withQuery('/sign-in'))
  }
  const registerPasskey = async () => {
    setPending(true)
    setError('')
    try {
      if (!keyReady) {
        const result = await authClient.passkey.addPasskey()
        if (result.error) throw new Error('パスキーを登録できませんでした。')
        setRegistered(true)
      }
      if (enrollment?.purpose === 'recover') await complete(viewer.data!.user.name)
    } catch (reason) {
      setError(authError(reason))
    } finally {
      setPending(false)
    }
  }
  const submitProfile = async (event: FormEvent) => {
    event.preventDefault()
    setPending(true)
    setError('')
    try {
      await complete(name)
    } catch (reason) {
      setError(authError(reason))
    } finally {
      setPending(false)
    }
  }
  return (
    <AuthFrame>
      <h1 className="page-heading mb-8">
        {profile ? 'プロフィールを登録' : keyReady ? 'アカウントを復旧' : 'パスキーを登録'}
      </h1>
      {(error || viewer.error) && (
        <Notice error className="mb-6">
          {error || viewer.error?.message}
        </Notice>
      )}
      {viewer.data?.session.assurance === 'setup' && enrollment ? (
        profile ? (
          <form
            className="grid gap-5"
            onSubmit={(e) => {
              void submitProfile(e)
            }}
          >
            <IconPicker
              label="プロフィール画像"
              current={viewer.data.user.image}
              value={icon}
              onChange={setIcon}
              disabled={pending}
            />
            <div className="field">
              <Label htmlFor="display-name">表示名</Label>
              <Input
                id="display-name"
                autoComplete="name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={100}
                required
              />
            </div>
            <Button className="h-11" disabled={pending}>
              {pending && <PendingIcon />}登録を完了
            </Button>
          </form>
        ) : (
          <Button
            className="h-11 w-full"
            disabled={pending}
            onClick={() => {
              void registerPasskey()
            }}
          >
            {pending ? <PendingIcon /> : <Fingerprint />}
            {keyReady ? '復旧を完了' : 'パスキーを登録'}
          </Button>
        )
      ) : !viewer.data && !viewer.error ? (
        <div role="status" aria-label="読み込み中">
          <PendingIcon />
        </div>
      ) : (
        <Button asChild className="w-full">
          <a href="/sign-in">ログインに戻る</a>
        </Button>
      )}
    </AuthFrame>
  )
}

const scopePresentation = (scope: string) => {
  switch (scope) {
    case 'openid':
      return { icon: IdCard, label: 'アカウントの識別' }
    case 'profile':
      return { icon: UserRound, label: 'プロフィールの参照' }
    case 'email':
      return { icon: Mail, label: 'メールアドレスの参照' }
    case 'offline_access':
      return { icon: RefreshCw, label: '継続的なアクセス' }
    case 'roles':
      return { icon: KeyRound, label: 'ロールの所属状況の参照' }
    default:
      return { icon: KeyRound, label: scope }
  }
}

export const AccessDenied = () => {
  const [client, setClient] = useState<{ name: string; icon: string | null } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const clientId = new URLSearchParams(location.search).get('client_id')
    if (!clientId) {
      setError('接続元のアプリからやり直してください。')
      return
    }
    authClient.oauth2
      .publicClient({ query: { client_id: clientId } })
      .then((result) => {
        if (result.error || !result.data) throw new Error('接続アプリを確認できません。')
        setClient({
          name: result.data.client_name ?? 'このアプリ',
          icon: result.data.logo_uri ?? null,
        })
      })
      .catch((reason: unknown) => setError(authError(reason)))
  }, [])
  const returnToApplication = async () => {
    setPending(true)
    setError('')
    try {
      const result = await authClient.oauth2.consent({
        accept: false,
        oauth_query: location.search.slice(1),
      })
      if (result.error)
        throw new Error('認可リクエストを確認できません。接続元のアプリからやり直してください。')
    } catch (reason) {
      setError(authError(reason))
      setPending(false)
    }
  }
  return (
    <AuthFrame>
      {client?.icon && (
        <ResourceIcon src={client.icon} alt={`${client.name}のアイコン`} className="mb-5 size-16">
          <ImagePlus />
        </ResourceIcon>
      )}
      <h1 className="page-heading mb-6">
        このアプリに
        <br />
        アクセスできません
      </h1>
      <p className="mb-3 text-sm leading-relaxed text-muted-foreground">
        {client?.name ?? 'このアプリ'}を利用する権限がありません。
      </p>
      <p className="mb-8 text-sm leading-relaxed text-muted-foreground">
        アクセスが必要な場合は、管理者にお問い合わせください。
      </p>
      {error && (
        <Notice error className="mb-6">
          {error}
        </Notice>
      )}
      <Button
        className="h-11 w-full"
        disabled={pending || !client}
        onClick={() => {
          void returnToApplication()
        }}
      >
        {pending && <PendingIcon />}元のアプリに戻る
      </Button>
    </AuthFrame>
  )
}

export const Consent = () => {
  const [client, setClient] = useState<(ApplicationProfile & { permissions: string[] }) | null>(
    null,
  )
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const params = new URLSearchParams(location.search)
    const clientId = params.get('client_id')
    if (!clientId) {
      setError('接続元のアプリからやり直してください。')
      return
    }
    api(
      `/application/profile?${new URLSearchParams({ client_id: clientId })}`,
      ApplicationProfileSchema,
    )
      .then((profile) => {
        setClient({ ...profile, permissions: getConsentPermissions(params) })
      })
      .catch((reason: unknown) => setError(authError(reason)))
  }, [])
  const decide = async (accept: boolean) => {
    setPending(true)
    setError('')
    try {
      const result = await authClient.oauth2.consent({ accept })
      if (result.error) throw new Error(result.error.message ?? '同意を送信できませんでした。')
    } catch (reason) {
      setError(authError(reason))
      setPending(false)
    }
  }
  return (
    <AuthFrame>
      {client && (client.banner || client.icon) && (
        <div className="mb-5">
          <ApplicationArtwork
            banner={
              client.banner && (
                <img
                  src={client.banner}
                  alt={`${client.name ?? 'アプリ'}のバナー`}
                  className="size-full rounded-xl object-cover"
                />
              )
            }
            icon={
              client.icon && (
                <ResourceIcon
                  src={client.icon}
                  alt={`${client.name ?? 'アプリ'}のアイコン`}
                  className="size-full rounded-xl"
                >
                  <ImagePlus />
                </ResourceIcon>
              )
            }
          />
        </div>
      )}
      <h1 className="page-heading mb-4 break-words">{client?.name ?? 'アプリ'}と連携</h1>
      {client?.description && (
        <p className="mb-3 whitespace-pre-line break-words text-sm leading-relaxed">
          {client.description}
        </p>
      )}
      {client?.publicUrl && (
        <div className="mb-6">
          <ApplicationLink url={client.publicUrl} />
        </div>
      )}
      {error && (
        <Notice error className="mb-6">
          {error}
        </Notice>
      )}
      {client && (
        <p className="mb-6 text-sm leading-relaxed text-muted-foreground">
          このアプリが、以下の情報や権限へのアクセスを求めています。
        </p>
      )}
      {client && (
        <ul
          aria-label="要求されている情報と権限"
          className="mb-8 space-y-1 rounded-lg bg-muted/70 p-2"
        >
          {client.permissions.map((scope) => {
            const { icon: Icon, label } = scopePresentation(scope)
            return (
              <li className="flex items-center gap-3 px-3 py-3 text-sm" key={scope}>
                <Icon
                  aria-hidden="true"
                  className="size-5 shrink-0 text-muted-foreground"
                  strokeWidth={1.5}
                />
                <span className="min-w-0 break-words leading-relaxed">{label}</span>
              </li>
            )
          })}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-3">
        <Button
          variant="secondary"
          disabled={pending || !client}
          onClick={() => {
            void decide(false)
          }}
        >
          許可しない
        </Button>
        <Button
          disabled={pending || !client}
          onClick={() => {
            void decide(true)
          }}
        >
          {pending && <PendingIcon />}連携を許可
        </Button>
      </div>
    </AuthFrame>
  )
}
