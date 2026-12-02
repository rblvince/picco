import { useSyncExternalStore } from 'react'
import { Home } from './components/Home.tsx'
import { LibraryPage } from './components/LibraryPage.tsx'
import { RunPage } from './components/RunPage.tsx'
import { LIBRARY_HASH, parseRoute } from './lib/route.ts'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('hashchange', onChange)
  return () => window.removeEventListener('hashchange', onChange)
}

export function App() {
  const route = parseRoute(useSyncExternalStore(subscribe, () => window.location.hash))
  const wide = route.page === 'run'

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 bg-sign-ink/95">
        <div className={`mx-auto flex h-14 items-center gap-4 px-4 sm:px-6 ${wide ? 'max-w-[1680px]' : 'max-w-6xl'}`}>
          <a href="#/" className="flex items-center gap-2.5 text-xl font-bold tracking-tight text-white">
            <span aria-hidden className="grid size-7 place-items-center rounded-[3px] bg-white text-base leading-none font-black text-sign-ink">
              P
            </span>
            Picco
          </a>
          <span className="hidden text-sm text-ink-3 sm:inline">clip dai picchi della chat</span>
          <nav aria-label="Sezioni" className="ml-auto flex items-center gap-1 text-sm">
            <a href="#/" aria-current={route.page === 'home' ? 'page' : undefined} className="rounded-[4px] px-2.5 py-1.5 text-ink-2 hover:text-white aria-[current=page]:text-white">
              Analisi
            </a>
            <a href={LIBRARY_HASH} aria-current={route.page === 'library' ? 'page' : undefined} className="rounded-[4px] px-2.5 py-1.5 text-ink-2 hover:text-white aria-[current=page]:text-white">
              Libreria
            </a>
          </nav>
        </div>
      </header>
      <main className={`mx-auto px-4 py-6 sm:px-6 ${wide ? 'max-w-[1680px]' : 'max-w-6xl sm:py-10'}`}>
        {route.page === 'run' ? (
          <RunPage key={route.id} id={route.id} clip={route.clip} />
        ) : route.page === 'library' ? (
          <LibraryPage />
        ) : (
          <Home />
        )}
      </main>
    </div>
  )
}
