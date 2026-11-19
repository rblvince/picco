import { useSyncExternalStore } from 'react'
import { Home } from './components/Home.tsx'
import { RunPage } from './components/RunPage.tsx'
import { parseRoute } from './lib/route.ts'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export function App() {
  const route = parseRoute(useSyncExternalStore(subscribe, () => window.location.hash))

  return (
    <div className="min-h-screen">
      <header className="border-b border-zinc-800/80">
        <div className="mx-auto flex max-w-6xl items-baseline gap-3 px-4 py-4">
          <a href="#/" className="text-xl font-semibold tracking-tight">
            Picco<span className="text-peak">.</span>
          </a>
          <span className="text-sm text-zinc-500">clip dai picchi della chat</span>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8">
        {route.page === 'run' ? <RunPage key={route.id} id={route.id} /> : <Home />}
      </main>
    </div>
  )
}
