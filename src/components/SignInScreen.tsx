interface Props {
  onSignIn: () => void
  isAuthenticating: boolean
  errorMessage: string | null
}

/** First-visit / post-sign-out page: app name + sign-in button only (PRD.md §10.5). */
export function SignInScreen({ onSignIn, isAuthenticating, errorMessage }: Props) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-8 px-6 text-center">
      <h1 className="text-3xl font-semibold tracking-tight">swaranidhi</h1>
      <button
        onClick={onSignIn}
        disabled={isAuthenticating}
        className="rounded-full bg-emerald-500 px-6 py-3 font-medium text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
      >
        {isAuthenticating ? 'Signing in…' : 'Sign in with Google'}
      </button>
      {errorMessage && <p className="max-w-sm text-sm text-red-400">{errorMessage}</p>}
    </div>
  )
}
