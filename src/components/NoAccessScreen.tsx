interface Props {
  email: string | null
  onSwitchAccount: () => void
  isAuthenticating: boolean
  errorMessage: string | null
}

/** Shown when the signed-in account cannot read the library folder (PRD.md §10.4). */
export function NoAccessScreen({ email, onSwitchAccount, isAuthenticating, errorMessage }: Props) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 px-6 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">swaranidhi</h1>
      <p className="max-w-sm text-sm text-slate-300">
        {email ? (
          <>
            This Google account (<span className="font-medium text-slate-100">{email}</span>) doesn't have access to
            the music library.
          </>
        ) : (
          <>This Google account doesn't have access to the music library.</>
        )}{' '}
        Ask the person who shares it with you, or sign in with a different account.
      </p>
      <button
        onClick={onSwitchAccount}
        disabled={isAuthenticating}
        className="rounded-full bg-emerald-500 px-6 py-3 font-medium text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
      >
        {isAuthenticating ? 'Signing in…' : 'Switch account'}
      </button>
      {errorMessage && <p className="max-w-sm text-sm text-red-400">{errorMessage}</p>}
    </div>
  )
}
