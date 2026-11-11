import type { FormEvent } from 'react'
import Bookmarks from './bookmarks'
import { SearchIcon } from './icons'
import './home.css'

// Anything that looks like a URL opens directly; everything else is a Google search
function searchUrl(query: string) {
  if (/^https?:\/\//i.test(query)) return query
  if (/^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(query)) return `https://${query}`
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`
}

type HomeProps = {
  onOpen: (section: string) => void
}

function Home({ onOpen }: HomeProps) {
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const query = String(new FormData(event.currentTarget).get('q') ?? '').trim()
    if (query) window.location.assign(searchUrl(query))
  }

  return (
    <main className="home">
      <header className="home__brand">
        <img className="home__logo" src="/logo.png" alt="" />
        <h1 className="home__title">abstract</h1>
      </header>

      <form className="home__search" role="search" onSubmit={search}>
        <SearchIcon className="home__search-icon" />
        <input
          name="q"
          type="text"
          enterKeyHint="search"
          autoComplete="off"
          placeholder="search something here"
          aria-label="Search"
        />
      </form>

      <Bookmarks onOpen={onOpen} />
    </main>
  )
}

export default Home
