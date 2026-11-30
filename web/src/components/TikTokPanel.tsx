import { useEffect, useState } from 'react'
import { api, errorMessage } from '../lib/api.ts'
import { useAsync } from '../lib/useAsync.ts'
import { Button, ErrorNote } from './ui.tsx'

/** TikTok account link. Status refreshes when the user comes back from the TikTok tab. */
export function TikTokPanel() {
  const status = useAsync(api.tiktokStatus)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { reload } = status

  useEffect(() => {
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])

  const connect = async () => {
    // Opened synchronously so the popup blocker treats it as a user action.
    const tab = window.open('about:blank', '_blank')
    setBusy(true)
    setError(null)
    try {
      const { url } = await api.tiktokConnect()
      if (tab) {
        tab.opener = null
        tab.location.href = url
      } else {
        window.location.assign(url)
      }
    } catch (reason: unknown) {
      tab?.close()
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  const disconnect = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.tiktokDisconnect()
      reload()
    } catch (reason: unknown) {
      setError(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }

  const data = status.data
  return (
    <div className="space-y-3 text-sm">
      {status.error && <ErrorNote>{status.error}</ErrorNote>}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && status.loading && <p className="text-zinc-500">Controllo…</p>}

      {data && !data.configured && (
        <p className="text-zinc-400">
          TikTok non è configurato. Aggiunga <code className="font-mono">TIKTOK_CLIENT_KEY</code> e{' '}
          <code className="font-mono">TIKTOK_CLIENT_SECRET</code> nel file <code className="font-mono">.env</code> e
          riavvii Picco.
        </p>
      )}

      {data?.configured && !data.connected && (
        <div className="flex items-center gap-3">
          <p className="flex-1 text-zinc-400">Nessun account collegato.</p>
          <Button tone="primary" disabled={busy} onClick={connect}>
            Collega TikTok
          </Button>
        </div>
      )}

      {data?.connected && (
        <div className="flex items-center gap-3">
          {data.user?.avatarUrl && (
            <img src={data.user.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-9 rounded-full" />
          )}
          <p className="min-w-0 flex-1 truncate">
            Collegato come <span className="font-medium">{data.user?.displayName ?? 'account TikTok'}</span>
          </p>
          <Button disabled={busy} onClick={disconnect}>
            Scollega
          </Button>
        </div>
      )}
    </div>
  )
}
