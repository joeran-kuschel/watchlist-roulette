import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import * as api from '../../api'
import { expectNoA11yViolations, makeFilm, mountWithApp } from '../../__tests__/helpers'
import { useWatchlistStore } from '../../stores/watchlist'
import { RouterView } from 'vue-router'
import WatchlistView from '../WatchlistView.vue'

vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api')>()),
  listFilms: vi.fn<typeof import('../../api').listFilms>(),
  updateFilm: vi.fn<typeof import('../../api').updateFilm>(),
  getFilm: vi.fn<typeof import('../../api').getFilm>(),
  startTmdbCheck: vi.fn<typeof import('../../api').startTmdbCheck>(),
  getTmdbCheck: vi.fn<typeof import('../../api').getTmdbCheck>(),
  getAddedYears: vi.fn<typeof import('../../api').getAddedYears>(),
}))
const mocked = vi.mocked(api)

const films = [
  makeFilm({ id: 1, title: 'Perfect Days' }),
  makeFilm({ id: 2, title: 'Aftersun', releaseYear: 2022, watchedAt: '2025-03-04T10:00:00.000Z' }),
  makeFilm({
    id: 3,
    title: 'Cléo from 5 to 7',
    letterboxdUrl: null,
    releaseYear: null,
    tmdb: { id: null, mediaType: 'movie', status: 'ambiguous', syncedAt: null },
  }),
  makeFilm({
    id: 4,
    title: 'Rare Home Video',
    tmdb: { id: null, mediaType: 'movie', status: 'not_found', syncedAt: null },
  }),
  makeFilm({
    id: 5,
    title: 'Broken Lookup',
    tmdb: { id: null, mediaType: 'movie', status: 'error', syncedAt: null },
  }),
]
// A copy, because the store replaces entries in the array it is given
const listing = (items = films, total = items.length, page = 1) => ({
  items: [...items],
  total,
  page,
  pageSize: 50,
})

beforeEach(() => {
  vi.resetAllMocks()
  mocked.listFilms.mockResolvedValue(listing())
  mocked.getAddedYears.mockResolvedValue({ years: [2022, 2020] })
  mocked.getTmdbCheck.mockResolvedValue({
    enabled: true,
    running: false,
    total: 0,
    done: 0,
    lastRun: null,
  })
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

/** jsdom has no matchMedia; this one reports a wide screen, where the table has visible column headers. */
const stubWideScreen = () =>
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))

describe('WatchlistView', () => {
  it('loads with the default view and lists the films in an accessible table', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(mocked.listFilms).toHaveBeenCalledWith({
      q: undefined,
      watched: 'all',
      sort: 'added_at',
      order: 'desc',
      page: 1,
      pageSize: 50,
    })
    expect(wrapper.get('h1').text()).toBe('Watchlist')
    expect(wrapper.text()).toContain('5 films')
    expect(wrapper.get('caption').text()).toBe('Films on your watchlist')
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([
      'Title',
      'Year',
      'Added',
      'Status',
      'Actions',
    ])
    expect(wrapper.findAll('tbody tr')).toHaveLength(5)
    await expectNoA11yViolations(wrapper.element)
  })

  it('reads the view from the URL', async () => {
    await mountWithApp(WatchlistView, '/watchlist?q=days&watched=false&sort=year-asc&page=2')
    expect(mocked.listFilms).toHaveBeenCalledWith({
      q: 'days',
      watched: 'false',
      sort: 'release_year',
      order: 'asc',
      page: 2,
      pageSize: 50,
    })
  })

  it('shows title links, years, dates, watched state and TMDB problems', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const rows = wrapper.findAll('tbody tr')
    const first = rows[0]!
    expect(first.get('th a').attributes('href')).toBe('/watchlist/1')
    expect(first.text()).toContain('2023')
    expect(first.text()).toContain('12 Mar 2025')
    expect(first.text()).toContain('To watch')
    expect(rows[1]!.text()).toContain('Watched 4 Mar 2025')
    expect(rows[2]!.get('th a').attributes('href')).toBe('/watchlist/3')
    expect(rows[2]!.text()).toContain('—')
    expect(rows[2]!.text()).toContain('Needs review: several TMDB matches')
    expect(rows[3]!.text()).toContain('Not found on TMDB')
    expect(rows[4]!.text()).toContain('TMDB lookup failed')
    expect(first.text()).not.toContain('TMDB')
  })

  it('offers per-film icon actions with the film in their names', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const names = (row: number) =>
      wrapper
        .findAll('tbody tr')
        [row]!.findAll('.watchlist__actions [aria-label]')
        .map((el) => el.attributes('aria-label'))
    expect(names(0)).toEqual(['Mark as watched: Perfect Days', 'Edit film: Perfect Days'])
    expect(names(1)).toEqual(['Mark as unwatched: Aftersun', 'Edit film: Aftersun'])
    expect(names(2)).toEqual([
      'Mark as watched: Cléo from 5 to 7',
      'Choose TMDB match: Cléo from 5 to 7',
      'Edit film: Cléo from 5 to 7',
    ])
    expect(wrapper.find('a[href="/watchlist/3/match"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/watchlist/1/edit"]').exists()).toBe(true)
    expect(wrapper.find('a[href="/watchlist/new"]').exists()).toBe(true)
  })

  it('remembers its query for the way back from a film page, also unknown values', async () => {
    const { router } = await mountWithApp(
      WatchlistView,
      '/watchlist?q=days&tmdb=ambiguous&sort=nonsense&page=2',
    )
    const store = useWatchlistStore()
    expect(store.listLocation.query).toEqual({
      q: 'days',
      tmdb: 'ambiguous',
      sort: 'nonsense',
      page: '2',
    })
    await router.push('/watchlist?watched=true')
    await flushPromises()
    expect(store.listLocation.query).toEqual({ watched: 'true' })
  })

  it('keeps the remembered query after a film was marked as watched', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?watched=false&page=2')
    mocked.updateFilm.mockResolvedValue(makeFilm({ id: 1, watchedAt: '2026-10-11T10:00:00.000Z' }))
    await wrapper.get('button[aria-label="Mark as watched: Perfect Days"]').trigger('click')
    await flushPromises()
    expect(useWatchlistStore().listLocation.query).toEqual({ watched: 'false', page: '2' })
  })

  it('marks a film as watched and announces it', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    mocked.updateFilm.mockResolvedValue(makeFilm({ id: 1, watchedAt: '2026-10-11T10:00:00.000Z' }))
    await wrapper.get('button[aria-label="Mark as watched: Perfect Days"]').trigger('click')
    await flushPromises()
    expect(mocked.updateFilm).toHaveBeenCalledWith(1, { watched: true })
    expect(wrapper.get('.watchlist__notice').text()).toBe('Perfect Days is marked as watched.')
    expect(wrapper.find('button[aria-label="Mark as unwatched: Perfect Days"]').exists()).toBe(true)
  })

  it('shows an error when the update fails', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    mocked.updateFilm.mockRejectedValue(new api.ApiError(404, 'Film not found'))
    await wrapper.get('button[aria-label="Mark as watched: Perfect Days"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Film not found')
  })

  it('puts the search into the URL and reloads', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist?page=3')
    await wrapper.get('#search').setValue('days')
    await wrapper.get('form[role="search"]').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ q: 'days' })
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ q: 'days', page: 1 }),
    )
  })

  it('reloads when the filter or sort changes', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#watched').setValue('true')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ watched: 'true' })
    await wrapper.get('#sort').setValue('title')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ watched: 'true', sort: 'title' })
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ watched: 'true', sort: 'title', order: 'asc' }),
    )
    expect(wrapper.text()).toContain('matching films')
  })

  it('pages with links and disables the unavailable direction', async () => {
    mocked.listFilms.mockResolvedValue(listing(films, 120, 2))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?page=2&sort=title')
    expect(wrapper.get('nav[aria-label="Pagination, bottom"] p').text()).toBe(
      'Showing 51–100 of 120',
    )
    expect(wrapper.get('a[aria-label="Previous page"]').attributes('href')).toBe(
      '/watchlist?sort=title',
    )
    expect(wrapper.get('a[aria-label="Next page"]').attributes('href')).toBe(
      '/watchlist?sort=title&page=3',
    )
  })

  it('disables Previous on the first page and Next on the last', async () => {
    mocked.listFilms.mockResolvedValue(listing(films, 5, 1))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('button[aria-label="Previous page"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="Next page"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('nav[aria-label="Pagination, bottom"] p').text()).toBe('Showing 1–5 of 5')
  })

  it('shows the empty state of an empty list', async () => {
    mocked.listFilms.mockResolvedValue(listing([], 0))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.text()).toContain('Your watchlist is empty')
    expect(wrapper.find('table').exists()).toBe(false)
    expect(wrapper.find('.card a[href="/import"]').exists()).toBe(true)
    await expectNoA11yViolations(wrapper.element)
  })

  it('shows the no-results state for a search and offers a reset', async () => {
    mocked.listFilms.mockResolvedValue(listing([], 0))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?q=zzz')
    expect(wrapper.text()).toContain('No films match your search')
    expect(wrapper.get('a[href="/watchlist"].btn').text()).toBe('Reset search')
  })

  it('shows a load error and retries', async () => {
    mocked.listFilms.mockRejectedValueOnce(new api.ApiError(0, 'x'))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('[role="alert"]').text()).toMatch(/Can't reach the server/)
    expect(wrapper.find('table').exists()).toBe(false)
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('tbody tr')).toHaveLength(5)
  })

  it('shows a loading message', async () => {
    mocked.listFilms.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('[aria-busy="true"]').text()).toBe('Loading films…')
  })

  it('forgets the notice when leaving', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const { useWatchlistStore } = await import('../../stores/watchlist')
    const store = useWatchlistStore()
    store.notice = 'Joy was added.'
    await flushPromises()
    expect(wrapper.get('.watchlist__notice').text()).toBe('Joy was added.')
    wrapper.unmount()
    expect(store.notice).toBe('')
  })
})

describe('WatchlistView: edge cases', () => {
  it('shows the film count and the singular for one film', async () => {
    mocked.listFilms.mockResolvedValue(listing([films[0]!], 1))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('.lead').text()).toBe('1 films')
    expect(wrapper.get('nav[aria-label="Pagination, bottom"] p').text()).toBe('Showing 1–1 of 1')
  })

  it('shows "Loading…" instead of a count until the list is there', async () => {
    mocked.listFilms.mockReturnValue(new Promise(() => {}))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('.lead').text()).toBe('Loading…')
  })

  it('keeps search, filter and sort in the pagination links', async () => {
    mocked.listFilms.mockResolvedValue(listing(films, 120, 2))
    const { wrapper } = await mountWithApp(
      WatchlistView,
      '/watchlist?q=days&watched=false&sort=year-asc&page=2',
    )
    const next = wrapper.get('a[aria-label="Next page"]').attributes('href')!
    expect(new URLSearchParams(next.split('?')[1])).toEqual(
      new URLSearchParams({ q: 'days', watched: 'false', sort: 'year-asc', page: '3' }),
    )
  })

  it('fills the form from the URL', async () => {
    const { wrapper } = await mountWithApp(
      WatchlistView,
      '/watchlist?q=days&watched=true&sort=title',
    )
    expect((wrapper.get('#search').element as HTMLInputElement).value).toBe('days')
    expect((wrapper.get('#watched').element as HTMLSelectElement).value).toBe('true')
    expect((wrapper.get('#sort').element as HTMLSelectElement).value).toBe('title')
  })

  it('falls back to the defaults for unknown values in the URL', async () => {
    await mountWithApp(WatchlistView, '/watchlist?watched=maybe&sort=nope&page=-2')
    expect(mocked.listFilms).toHaveBeenCalledWith(
      expect.objectContaining({ watched: 'all', sort: 'added_at', order: 'desc', page: 1 }),
    )
  })

  it('follows the back button: the form and the list return to the earlier state', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#search').setValue('days')
    await wrapper.get('form[role="search"]').trigger('submit')
    await flushPromises()
    router.back()
    await flushPromises()
    expect((wrapper.get('#search').element as HTMLInputElement).value).toBe('')
    expect(mocked.listFilms).toHaveBeenLastCalledWith(expect.objectContaining({ q: undefined }))
  })

  it('does not put a search of only spaces into the URL', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#search').setValue('   ')
    await wrapper.get('form[role="search"]').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('searches for a non-ASCII title', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#search').setValue('Cléo 千尋')
    await wrapper.get('form[role="search"]').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ q: 'Cléo 千尋' })
    expect(mocked.listFilms).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'Cléo 千尋' }))
  })

  it('goes back to page 1 when the sort changes', async () => {
    mocked.listFilms.mockResolvedValue(listing(films, 120, 3))
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist?page=3')
    await wrapper.get('#sort').setValue('title')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ sort: 'title' })
  })

  it('offers the six sort choices and the three watched filters with labels', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.findAll('#sort option').map((o) => o.text())).toEqual([
      'Date added, newest first',
      'Date added, oldest first',
      'Release year, newest first',
      'Release year, oldest first',
      'Title, A to Z',
      'Title, Z to A',
    ])
    expect(wrapper.findAll('#watched option').map((o) => o.text())).toEqual([
      'All films',
      'Unwatched',
      'Watched',
    ])
  })

  it('resets a search through the link to the plain watchlist', async () => {
    mocked.listFilms.mockResolvedValue(listing([], 0))
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist?watched=true')
    expect(wrapper.text()).toContain('No films match your search')
    await wrapper.get('a.btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/watchlist')
    expect(useWatchlistStore().listLocation.query).toEqual({})
  })

  it('treats a watched filter alone as filtered when nothing matches', async () => {
    mocked.listFilms.mockResolvedValue(listing([], 0))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?watched=false')
    expect(wrapper.text()).not.toContain('Your watchlist is empty')
  })

  it('keeps showing the table when only the update fails, with the error above it', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    mocked.updateFilm.mockRejectedValue(new api.ApiError(0, 'x'))
    await wrapper.get('button[aria-label="Mark as watched: Perfect Days"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toMatch(/Can't reach the server/)
    expect(wrapper.findAll('tbody tr')).toHaveLength(5)
  })

  it('un-marks a watched film', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    mocked.updateFilm.mockResolvedValue(makeFilm({ id: 2, title: 'Aftersun', watchedAt: null }))
    await wrapper.get('button[aria-label="Mark as unwatched: Aftersun"]').trigger('click')
    await flushPromises()
    expect(mocked.updateFilm).toHaveBeenCalledWith(2, { watched: false })
    expect(wrapper.get('.watchlist__notice').text()).toBe('Aftersun is marked as unwatched.')
    expect(wrapper.find('button[aria-label="Mark as watched: Aftersun"]').exists()).toBe(true)
  })

  it('shows a long title and a film without year and link', async () => {
    const title = 'Eine sehr lange Überschrift '.repeat(10).trim()
    mocked.listFilms.mockResolvedValue(
      listing([makeFilm({ title, releaseYear: null, letterboxdUrl: null })]),
    )
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('tbody th').text()).toBe(title)
    expect(wrapper.findAll('tbody td')[0]!.text()).toBe('—')
    expect(wrapper.get('tbody th a').attributes('href')).toMatch(/^\/watchlist\/\d+$/)
  })

  it('links the title to the details page in the same tab, with the title as its only text', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const link = wrapper.get('tbody th a')
    expect(link.attributes('target')).toBeUndefined()
    expect(link.attributes('href')).toBe('/watchlist/1')
    expect(link.text()).toBe('Perfect Days')
  })

  it('has no axe violations in the load error, the no-results and the loading state', async () => {
    mocked.listFilms.mockRejectedValueOnce(new api.ApiError(500, 'x'))
    const error = await mountWithApp(WatchlistView, '/watchlist')
    expect(error.wrapper.find('[role="alert"]').exists()).toBe(true)
    await expectNoA11yViolations(error.wrapper.element)
    error.wrapper.unmount()

    mocked.listFilms.mockResolvedValue(listing([], 0))
    const none = await mountWithApp(WatchlistView, '/watchlist?q=zzz')
    expect(none.wrapper.text()).toContain('No films match your search')
    await expectNoA11yViolations(none.wrapper.element)
    none.wrapper.unmount()

    mocked.listFilms.mockReturnValue(new Promise(() => {}))
    const loading = await mountWithApp(WatchlistView, '/watchlist')
    await expectNoA11yViolations(loading.wrapper.element)
  })

  it('has no axe violations in the paged table with disabled buttons', async () => {
    mocked.listFilms.mockResolvedValue(listing(films, 120, 3))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?page=3')
    expect(wrapper.get('nav[aria-label="Pagination, bottom"] p').text()).toBe(
      'Showing 101–120 of 120',
    )
    await expectNoA11yViolations(wrapper.element)
  })

  it('returns to the same list from two film pages in a row, and the last list wins', async () => {
    mocked.getFilm.mockImplementation(async (id) => films.find((f) => f.id === id)!)
    const { wrapper, router } = await mountWithApp(RouterView, '/watchlist?q=a&sort=title&page=2')
    const openFilm = async (name: string) => {
      await wrapper.get(`a[href^="/watchlist/"][href$="/${name}"]`).trigger('click')
      await vi.waitFor(() => expect(wrapper.find('.back a').exists()).toBe(true))
    }
    const goBack = async () => {
      await wrapper.get('.back a').trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/watchlist'))
      await flushPromises()
    }
    await openFilm('1')
    expect(wrapper.get('.back a').attributes('href')).toBe('/watchlist?q=a&sort=title&page=2')
    await goBack()
    expect(router.currentRoute.value.fullPath).toBe('/watchlist?q=a&sort=title&page=2')
    await openFilm('2')
    await goBack()
    expect(router.currentRoute.value.fullPath).toBe('/watchlist?q=a&sort=title&page=2')

    await router.push('/watchlist?watched=true')
    await flushPromises()
    await openFilm('1')
    expect(wrapper.get('.back a').attributes('href')).toBe('/watchlist?watched=true')
  })

  it('does not reload the list when the user leaves for another screen', async () => {
    const { router } = await mountWithApp(RouterView, '/watchlist')
    expect(mocked.listFilms).toHaveBeenCalledTimes(1)
    await router.push('/watchlist/new')
    await flushPromises()
    expect(mocked.listFilms).toHaveBeenCalledTimes(1)
  })

  it('does not show a backwards range when the page is past the end', async () => {
    mocked.listFilms.mockResolvedValue(listing([], 120, 100))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?page=100')
    expect(wrapper.get('nav[aria-label="Pagination, bottom"] p').text()).not.toMatch(/Showing 4951/)
  })
})

describe('WatchlistView TMDB status filter', () => {
  it('offers a labelled select with every status', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('label[for="tmdb"]').text()).toBe('TMDB status')
    expect(wrapper.findAll('#tmdb option').map((o) => [o.attributes('value'), o.text()])).toEqual([
      ['all', 'Any status'],
      ['pending', 'Pending'],
      ['ambiguous', 'Needs review'],
      ['not_found', 'Not found'],
      ['error', 'Lookup failed'],
      ['matched', 'Matched'],
    ])
    expect((wrapper.get('#tmdb').element as HTMLSelectElement).value).toBe('all')
  })

  it('puts the choice into the URL, reloads with tmdbStatus and keeps the other filters', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist?watched=false&page=2')
    await wrapper.get('#tmdb').setValue('ambiguous')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ watched: 'false', tmdb: 'ambiguous' })
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ watched: 'false', tmdbStatus: 'ambiguous', page: 1 }),
    )
    expect(wrapper.text()).toContain('matching films')
  })

  it('takes the status out of the URL again when "Any status" is chosen', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist?tmdb=pending')
    await wrapper.get('#tmdb').setValue('all')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ tmdbStatus: undefined }),
    )
  })

  it('fills the select from the URL and sends the status', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?tmdb=not_found')
    expect((wrapper.get('#tmdb').element as HTMLSelectElement).value).toBe('not_found')
    expect(mocked.listFilms).toHaveBeenCalledWith(
      expect.objectContaining({ tmdbStatus: 'not_found' }),
    )
  })

  it('ignores an unknown status in the URL', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?tmdb=nope')
    expect((wrapper.get('#tmdb').element as HTMLSelectElement).value).toBe('all')
    expect(mocked.listFilms).toHaveBeenCalledWith(
      expect.objectContaining({ tmdbStatus: undefined }),
    )
  })

  it('keeps the status in the pagination links', async () => {
    mocked.listFilms.mockResolvedValue(listing(films, 120, 2))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?tmdb=pending&page=2')
    const next = wrapper.get('a[aria-label="Next page"]').attributes('href')!
    expect(new URLSearchParams(next.split('?')[1])).toEqual(
      new URLSearchParams({ tmdb: 'pending', page: '3' }),
    )
  })

  it('shows the no-results state and the reset link when no film has the status', async () => {
    mocked.listFilms.mockResolvedValue(listing([], 0))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?tmdb=error')
    expect(wrapper.text()).toContain('No films match your search')
    expect(wrapper.get('a[href="/watchlist"].btn').text()).toBe('Reset search')
  })

  it('has no accessibility violations with the status chosen', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?tmdb=ambiguous')
    expect(wrapper.find('#tmdb').exists()).toBe(true)
    await expectNoA11yViolations(wrapper.element)
  })
})

describe('WatchlistView year added filter', () => {
  const options = (wrapper: {
    findAll: (selector: string) => { attributes: (n: string) => unknown; text: () => string }[]
  }) => wrapper.findAll('#added option').map((o) => [o.attributes('value'), o.text()])

  it('offers a labelled select with any year and the years that have films', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('label[for="added"]').text()).toBe('Year added')
    expect(mocked.getAddedYears).toHaveBeenCalledWith('all')
    expect(options(wrapper)).toEqual([
      ['all', 'Any year'],
      ['2022', '2022'],
      ['2020', '2020'],
    ])
    expect((wrapper.get('#added').element as HTMLSelectElement).value).toBe('all')
    await expectNoA11yViolations(wrapper.element)
  })

  it('puts the year into the URL, reloads with addedYear and goes back to page 1', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist?watched=false&page=2')
    await wrapper.get('#added').setValue(2022)
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ watched: 'false', added: '2022' })
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ watched: 'false', addedYear: 2022, page: 1 }),
    )
  })

  it('shows the year of the URL and sends it to the API', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?added=2020')
    expect((wrapper.get('#added').element as HTMLSelectElement).value).toBe('2020')
    expect(mocked.listFilms).toHaveBeenLastCalledWith(expect.objectContaining({ addedYear: 2020 }))
  })

  it('keeps a year of the URL that has no films in the choices', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?added=2019')
    expect(options(wrapper)).toContainEqual(['2019', '2019'])
    expect((wrapper.get('#added').element as HTMLSelectElement).value).toBe('2019')
  })

  it('ignores a year outside the range in the URL', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?added=1800')
    expect((wrapper.get('#added').element as HTMLSelectElement).value).toBe('all')
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ addedYear: undefined }),
    )
  })

  it('goes back to any year', async () => {
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist?added=2022')
    await wrapper.get('#added').setValue('all')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('still works when the years cannot be loaded', async () => {
    mocked.getAddedYears.mockRejectedValue(new api.ApiError(0, 'The server could not be reached'))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(options(wrapper)).toEqual([['all', 'Any year']])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })
})

describe('WatchlistView pending badge', () => {
  const pending = makeFilm({
    id: 6,
    title: 'Fresh Import',
    tmdb: { id: null, mediaType: 'movie', status: 'pending', syncedAt: null },
  })
  const matched = makeFilm({
    id: 7,
    title: 'Done Film',
    tmdb: { id: 9, mediaType: 'movie', status: 'matched', syncedAt: '2026-10-11T12:00:00.000Z' },
  })

  it('shows a neutral badge for a film that is waiting for its TMDB lookup', async () => {
    mocked.listFilms.mockResolvedValue(listing([pending, matched]))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const [pendingRow, matchedRow] = wrapper.findAll('tbody tr')
    const badge = pendingRow!.findAll('.badge').find((b) => b.text() === 'Waiting for TMDB data')!
    expect(badge.classes()).not.toContain('badge--warn')
    expect(matchedRow!.text()).not.toContain('Waiting for TMDB data')
  })

  it('offers no "Choose TMDB match" button for a pending film', async () => {
    mocked.listFilms.mockResolvedValue(listing([pending]))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.find('a[href="/watchlist/6/match"]').exists()).toBe(false)
  })

  it('shows the pending badge next to "Watched" and keeps the problem badges separate', async () => {
    const watchedPending = makeFilm({ ...pending, id: 8, watchedAt: '2025-03-04T10:00:00.000Z' })
    mocked.listFilms.mockResolvedValue(listing([watchedPending, films[2]!]))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const [first, second] = wrapper.findAll('tbody tr')
    expect(first!.text()).toContain('Watched 4 Mar 2025')
    expect(first!.text()).toContain('Waiting for TMDB data')
    expect(second!.text()).toContain('Needs review: several TMDB matches')
    expect(second!.text()).not.toContain('Waiting for TMDB data')
  })

  it('never shows the pending badge for any other TMDB status', async () => {
    mocked.listFilms.mockResolvedValue(listing([matched, ...films]))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.findAll('tbody tr')).toHaveLength(6)
    expect(wrapper.text()).not.toContain('Waiting for TMDB data')
  })

  it('shows the badge once per pending film, as plain text without a live region or alert', async () => {
    const second = makeFilm({
      id: 9,
      title: 'Also Fresh',
      tmdb: { id: null, mediaType: 'movie', status: 'pending', syncedAt: null },
    })
    mocked.listFilms.mockResolvedValue(listing([pending, second]))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    for (const row of wrapper.findAll('tbody tr')) {
      expect(row.text().split('Waiting for TMDB data')).toHaveLength(2)
      expect(row.find('[role="alert"], [role="status"], [aria-live]').exists()).toBe(false)
    }
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('shows the badge when the list is filtered to pending films', async () => {
    mocked.listFilms.mockResolvedValue(listing([pending], 1))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?tmdb=pending')
    expect(mocked.listFilms).toHaveBeenCalledWith(
      expect.objectContaining({ tmdbStatus: 'pending' }),
    )
    expect(wrapper.get('tbody tr').text()).toContain('Waiting for TMDB data')
  })

  it('has no accessibility violations with pending films in the table', async () => {
    mocked.listFilms.mockResolvedValue(listing([pending, matched]))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.text()).toContain('Waiting for TMDB data')
    await expectNoA11yViolations(wrapper.element)
  })
})

describe('WatchlistView table semantics (the rows become cards on small screens)', () => {
  it('states the table, row, header and cell roles, so the structure survives the card layout', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.get('table').attributes('role')).toBe('table')
    expect(wrapper.findAll('[role="rowgroup"]').map((e) => e.element.tagName)).toEqual([
      'THEAD',
      'TBODY',
    ])
    expect(wrapper.findAll('[role="row"]')).toHaveLength(films.length + 1)
    expect(wrapper.findAll('[role="columnheader"]').map((e) => e.text())).toEqual([
      'Title',
      'Year',
      'Added',
      'Status',
      'Actions',
    ])
    expect(wrapper.findAll('tbody [role="rowheader"]')).toHaveLength(films.length)
    expect(wrapper.findAll('tbody [role="cell"]')).toHaveLength(films.length * 4)
    await expectNoA11yViolations(wrapper.element)
  })

  it('keeps the title as the row header and the year, date, status and actions as cells, in this order', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const row = wrapper.get('tbody tr')
    expect(row.element.children[0]!.getAttribute('role')).toBe('rowheader')
    const cells = Array.from(row.element.children).slice(1)
    expect(cells).toHaveLength(4)
    const kinds = [
      'watchlist__year',
      'watchlist__added',
      'watchlist__status-cell',
      'watchlist__actions',
    ]
    cells.forEach((cell, i) =>
      expect(cell.classList.contains(kinds[i]!), `${kinds[i]} is cell ${i + 1}`).toBe(true),
    )
  })

  it('shows a dash for a missing year, and the date cell holds only the date, because its label is drawn by CSS', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.findAll('tbody tr')[2]!.get('.watchlist__year').text()).toBe('—')
    // the "Added" label of the card is drawn by CSS only, so the cell text is just the date
    expect(wrapper.get('.watchlist__added').text()).toBe('12 Mar 2025')
  })
})

describe('WatchlistView table states', () => {
  it('shows a watched film with a TMDB problem with both badges and a long title unbroken in one row header', async () => {
    const title = 'Supercalifragilisticexpialidocious'.repeat(3)
    mocked.listFilms.mockResolvedValue(
      listing([
        makeFilm({
          id: 9,
          title,
          watchedAt: '2025-03-04T10:00:00.000Z',
          tmdb: { id: null, mediaType: 'movie', status: 'ambiguous', syncedAt: null },
        }),
      ]),
    )
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const row = wrapper.get('tbody tr')
    expect(row.get('[role="rowheader"]').text()).toBe(title)
    expect(row.get('.watchlist__status-cell').text()).toContain('Watched 4 Mar 2025')
    expect(row.get('.watchlist__status-cell').text()).toContain(
      'Needs review: several TMDB matches',
    )
    await expectNoA11yViolations(wrapper.element)
  })

  it('renders no table for an empty watchlist', async () => {
    mocked.listFilms.mockResolvedValue(listing([], 0))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.find('table').exists()).toBe(false)
    expect(wrapper.text()).toContain('Your watchlist is empty')
  })

  describe('TMDB check', () => {
    const idle = { enabled: true, running: false, total: 0, done: 0, lastRun: null }
    const summary = {
      matched: 1,
      notFound: 0,
      ambiguous: 0,
      error: 0,
      unreachable: 0,
      stopped: null,
      finishedAt: '2026-10-16T10:00:00.000Z',
    }

    it('shows the panel with its button above the filters', async () => {
      const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
      const button = wrapper.get('button.btn:not([aria-label])')
      expect(button.text()).toBe('Check TMDB again')
      expect(wrapper.get('section[aria-labelledby="tmdb-check-heading"] h2').text()).toBe(
        'TMDB data',
      )
      // Only the store asks, once, whether TMDB is on; the panel waits for the click
      expect(mocked.getTmdbCheck).toHaveBeenCalledTimes(1)
    })

    it('reloads the list with the current view when the check has finished', async () => {
      // The first answer is for the store's question whether TMDB is on
      mocked.getTmdbCheck
        .mockResolvedValueOnce(idle)
        .mockResolvedValueOnce(idle)
        .mockResolvedValue({ ...idle, total: 1, done: 1, lastRun: summary })
      mocked.startTmdbCheck.mockResolvedValue({ started: true })
      const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?q=days&page=2')
      expect(mocked.listFilms).toHaveBeenCalledTimes(1)
      await wrapper.get('section[aria-labelledby="tmdb-check-heading"] button').trigger('click')
      await flushPromises()
      expect(mocked.listFilms).toHaveBeenCalledTimes(2)
      expect(mocked.listFilms).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'days', page: 2 }),
      )
      expect(
        wrapper.get('section[aria-labelledby="tmdb-check-heading"] [role="status"]').text(),
      ).toContain('TMDB check finished')
    })

    it('shows the new statuses after the reload', async () => {
      // The first answer is for the store's question whether TMDB is on
      mocked.getTmdbCheck
        .mockResolvedValueOnce(idle)
        .mockResolvedValueOnce(idle)
        .mockResolvedValue({ ...idle, total: 1, done: 1, lastRun: summary })
      mocked.startTmdbCheck.mockResolvedValue({ started: true })
      const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
      expect(wrapper.text()).toContain('Not found on TMDB')
      mocked.listFilms.mockResolvedValue(listing(films.filter((f) => f.id !== 4)))
      await wrapper.get('section[aria-labelledby="tmdb-check-heading"] button').trigger('click')
      await flushPromises()
      expect(wrapper.text()).not.toContain('Not found on TMDB')
    })

    it('does not reload the list when the check could not start', async () => {
      mocked.getTmdbCheck.mockResolvedValue(idle)
      mocked.startTmdbCheck.mockRejectedValue(
        new api.ApiError(503, 'TMDB is not configured.', 'tmdb_unavailable'),
      )
      const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
      await wrapper.get('section[aria-labelledby="tmdb-check-heading"] button').trigger('click')
      await flushPromises()
      expect(mocked.listFilms).toHaveBeenCalledTimes(1)
      expect(wrapper.get('[role="alert"]').text()).toContain('TMDB is not configured.')
    })
  })
})

describe('WatchlistView when TMDB is not configured', () => {
  const pending = makeFilm({
    id: 6,
    title: 'Fresh Import',
    tmdb: { id: null, mediaType: 'movie', status: 'pending', syncedAt: null },
  })
  const off = { enabled: false, running: false, total: 0, done: 0, lastRun: null }
  const OFF_TEXT =
    'TMDB data is turned off, so films get no poster or details. Set TMDB_ACCESS_TOKEN and restart the app.'
  const mountList = (items = [pending, ...films]) => {
    mocked.listFilms.mockResolvedValue(listing(items))
    return mountWithApp(WatchlistView, '/watchlist')
  }

  it('shows the hint in a TMDB data section instead of the check panel', async () => {
    mocked.getTmdbCheck.mockResolvedValue(off)
    const { wrapper } = await mountList()
    const section = wrapper.get('section[aria-labelledby="tmdb-off-heading"]')
    expect(section.get('h2').text()).toBe('TMDB data')
    expect(section.get('[role="status"]').text()).toBe(OFF_TEXT)
    expect(wrapper.find('section[aria-labelledby="tmdb-check-heading"]').exists()).toBe(false)
    expect(wrapper.findAll('button').map((b) => b.text())).not.toContain('Check TMDB again')
  })

  it('shows "TMDB data is off" instead of "Waiting for TMDB data" on pending films', async () => {
    mocked.getTmdbCheck.mockResolvedValue(off)
    const { wrapper } = await mountList()
    const row = wrapper.findAll('tbody tr').find((r) => r.text().includes('Fresh Import'))!
    expect(row.text()).toContain('TMDB data is off')
    expect(wrapper.text()).not.toContain('Waiting for TMDB data')
  })

  it('hides the Choose TMDB match buttons, but keeps the other row actions', async () => {
    mocked.getTmdbCheck.mockResolvedValue(off)
    const { wrapper } = await mountList()
    expect(wrapper.find('[aria-label^="Choose TMDB match"]').exists()).toBe(false)
    expect(wrapper.find('a[href$="/match"]').exists()).toBe(false)
    expect(wrapper.find('[aria-label="Edit film: Cléo from 5 to 7"]').exists()).toBe(true)
  })

  it('keeps the problem badges for films with a TMDB problem', async () => {
    mocked.getTmdbCheck.mockResolvedValue(off)
    const { wrapper } = await mountList()
    expect(wrapper.text()).toContain('Needs review: several TMDB matches')
    expect(wrapper.text()).toContain('Not found on TMDB')
  })

  it('shows the panel, the waiting badge and the match buttons when TMDB is on', async () => {
    const { wrapper } = await mountList()
    expect(wrapper.find('section[aria-labelledby="tmdb-off-heading"]').exists()).toBe(false)
    expect(wrapper.find('section[aria-labelledby="tmdb-check-heading"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Waiting for TMDB data')
    expect(wrapper.text()).not.toContain('TMDB data is off')
    expect(wrapper.find('[aria-label^="Choose TMDB match"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('TMDB_ACCESS_TOKEN')
  })

  it('shows no hint and keeps the normal view while it is unknown, because the request failed', async () => {
    mocked.getTmdbCheck.mockRejectedValue(new api.ApiError(0, 'unreachable'))
    const { wrapper } = await mountList()
    expect(wrapper.text()).not.toContain('TMDB_ACCESS_TOKEN')
    expect(wrapper.text()).not.toContain('TMDB data is off')
    expect(wrapper.text()).toContain('Waiting for TMDB data')
    expect(wrapper.find('section[aria-labelledby="tmdb-check-heading"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label^="Choose TMDB match"]').exists()).toBe(true)
  })

  it('has no axe violations with the hint', async () => {
    mocked.getTmdbCheck.mockResolvedValue(off)
    const { wrapper } = await mountList()
    expect(wrapper.text()).toContain('TMDB_ACCESS_TOKEN')
    await expectNoA11yViolations(wrapper.element)
  })
})

describe('WatchlistView: sorting by the column headers', () => {
  const headerButtons = (wrapper: Awaited<ReturnType<typeof mountWithApp>>['wrapper']) =>
    wrapper.findAll('thead th button').map((b) => b.text())
  const sortOf = (wrapper: Awaited<ReturnType<typeof mountWithApp>>['wrapper'], column: string) =>
    wrapper.get(`#sort-${column}`).element.closest('th')!.getAttribute('aria-sort')

  it('shows header buttons for Title, Year and Added, and no sort list, on a wide screen', async () => {
    stubWideScreen()
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.find('#sort').exists()).toBe(false)
    expect(headerButtons(wrapper)).toEqual(['Title', 'Year', 'Added'])
    expect(wrapper.findAll('thead th').map((th) => th.text())).toEqual([
      'Title',
      'Year',
      'Added',
      'Status',
      'Actions',
    ])
    expect(wrapper.findAll('thead th')[3]!.find('button').exists()).toBe(false)
    await expectNoA11yViolations(wrapper.element)
  })

  it('marks only the sorted column with aria-sort, and shows the direction by an arrow', async () => {
    stubWideScreen()
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?sort=year-asc')
    expect(sortOf(wrapper, 'year')).toBe('ascending')
    expect(sortOf(wrapper, 'title')).toBeNull()
    expect(sortOf(wrapper, 'added')).toBeNull()
    expect(wrapper.get('#sort-year svg path').attributes('d')).toBe('M12 19V5M5 12l7-7 7 7')
    expect(wrapper.get('#sort-title svg path').attributes('d')).not.toBe('M12 19V5M5 12l7-7 7 7')
    await expectNoA11yViolations(wrapper.element)
  })

  it('sorts newest first by default, and a second click reverses it', async () => {
    stubWideScreen()
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    expect(sortOf(wrapper, 'added')).toBe('descending')
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ sort: 'year-desc' })
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'release_year', order: 'desc', page: 1 }),
    )
    expect(sortOf(wrapper, 'year')).toBe('descending')
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ sort: 'year-asc' })
    expect(sortOf(wrapper, 'year')).toBe('ascending')
  })

  it('sorts titles A to Z first, then Z to A', async () => {
    stubWideScreen()
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#sort-title').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ sort: 'title' })
    await wrapper.get('#sort-title').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ sort: 'title-desc' })
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'title', order: 'desc' }),
    )
    expect(sortOf(wrapper, 'title')).toBe('descending')
  })

  it('goes from the default to the oldest first when Added is clicked', async () => {
    stubWideScreen()
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#sort-added').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ sort: 'added-asc' })
  })

  it('keeps the search and filters, goes back to page 1, and ignores unsent text in the search field', async () => {
    stubWideScreen()
    mocked.listFilms.mockResolvedValue(listing(films, 120, 2))
    const { wrapper, router } = await mountWithApp(
      WatchlistView,
      '/watchlist?q=days&watched=false&page=2',
    )
    await wrapper.get('#search').setValue('something else, not submitted')
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({
      q: 'days',
      watched: 'false',
      sort: 'year-desc',
    })
  })

  it('announces the new order', async () => {
    stubWideScreen()
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    expect(wrapper.get('.watchlist__notice').text()).toBe('Sorted by release year, newest first')
  })

  it('forgets the sort message when the search or a filter changes', async () => {
    stubWideScreen()
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    await wrapper.get('#watched').setValue('false')
    await flushPromises()
    expect(wrapper.get('.watchlist__notice').text()).toBe('')
  })

  it('puts the focus back on the header button once the reloaded list is shown', async () => {
    stubWideScreen()
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('#sort-year').element)
  })

  it('does not take the focus on a later reload that no header click caused', async () => {
    stubWideScreen()
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    ;(document.activeElement as HTMLElement).blur()
    await useWatchlistStore().load({
      watched: 'all',
      sort: 'added_at',
      order: 'desc',
      page: 1,
      pageSize: 50,
    })
    await flushPromises()
    expect(document.activeElement).toBe(document.body)
  })

  it('keeps the sort list and plain column titles on a narrow screen, with the same sorts', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?sort=title-desc')
    expect(wrapper.find('thead th button').exists()).toBe(false)
    expect((wrapper.get('#sort').element as HTMLSelectElement).value).toBe('title-desc')
    await wrapper.get('#sort').setValue('year-asc')
    await flushPromises()
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'release_year', order: 'asc' }),
    )
  })
})

describe('WatchlistView: sorting by the column headers, edge cases', () => {
  /** A matchMedia stub whose result can be switched, like resizing the window across the 800px breakpoint. */
  const stubResizableScreen = (narrow: boolean) => {
    const listeners = new Set<(e: { matches: boolean }) => void>()
    vi.stubGlobal('matchMedia', () => ({
      matches: narrow,
      addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: (e: { matches: boolean }) => void) =>
        listeners.delete(fn),
    }))
    return (matches: boolean) => listeners.forEach((fn) => fn({ matches }))
  }

  it('switches between header buttons and the sort list when the window is resized, keeping the sort', async () => {
    const resize = stubResizableScreen(false)
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?sort=year-asc')
    expect(wrapper.find('#sort').exists()).toBe(false)
    resize(true)
    await flushPromises()
    expect(wrapper.find('thead th button').exists()).toBe(false)
    expect((wrapper.get('#sort').element as HTMLSelectElement).value).toBe('year-asc')
    expect(wrapper.findAll('thead th')[1]!.attributes('aria-sort')).toBe('ascending')
    resize(false)
    await flushPromises()
    expect(wrapper.find('#sort').exists()).toBe(false)
    expect(wrapper.get('#sort-year').element.closest('th')!.getAttribute('aria-sort')).toBe(
      'ascending',
    )
  })

  it('shows the default sort (Added, newest first) when the URL has an unknown sort', async () => {
    stubWideScreen()
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?sort=bogus')
    expect(wrapper.get('#sort-added').element.closest('th')!.getAttribute('aria-sort')).toBe(
      'descending',
    )
    expect(wrapper.findAll('thead th[aria-sort]')).toHaveLength(1)
    await wrapper.get('#sort-added').trigger('click')
    await flushPromises()
    expect(mocked.listFilms).toHaveBeenLastCalledWith(
      expect.objectContaining({ sort: 'added_at', order: 'asc' }),
    )
  })

  it('uses a focusable native button in the header, so Enter and Space work (jsdom cannot press keys)', async () => {
    stubWideScreen()
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    const button = wrapper.get('#sort-title').element as HTMLButtonElement
    expect(button.tagName).toBe('BUTTON')
    expect(button.type).toBe('button')
    button.focus()
    expect(document.activeElement).toBe(button)
    await wrapper.get('#sort-title').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ sort: 'title' })
  })

  it('treats a double click before the list reloads as one sort, not as a reversal', async () => {
    stubWideScreen()
    const { wrapper, router } = await mountWithApp(WatchlistView, '/watchlist')
    const button = wrapper.get('#sort-year')
    await button.trigger('click')
    await button.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ sort: 'year-desc' })
  })

  it('shows an alert and no header buttons when the reload after a click fails', async () => {
    stubWideScreen()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    mocked.listFilms.mockRejectedValueOnce(new api.ApiError(500, 'Server error'))
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.find('thead').exists()).toBe(false)
  })

  it('does not take the focus on a later reload after a failed reload that followed a header click', async () => {
    stubWideScreen()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    mocked.listFilms.mockRejectedValueOnce(new api.ApiError(0, 'unreachable'))
    await wrapper.get('#sort-year').trigger('click')
    await flushPromises()
    ;(document.activeElement as HTMLElement).blur()
    await useWatchlistStore().load({
      watched: 'all',
      sort: 'added_at',
      order: 'desc',
      page: 1,
      pageSize: 50,
    })
    await flushPromises()
    expect(document.activeElement).toBe(document.body)
  })

  it('removes its media query listener when the view is unmounted', async () => {
    const remove = vi.fn<(type: string, listener: unknown) => void>()
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: remove,
    }))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    wrapper.unmount()
    expect(remove).toHaveBeenCalledWith('change', expect.any(Function))
  })
})

describe('WatchlistView: pagination at the top', () => {
  it('repeats a compact pager above the table when there is more than one page', async () => {
    mocked.listFilms.mockResolvedValue(listing(films, 120, 2))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist?page=2&sort=title')
    const top = wrapper.get('nav[aria-label="Pagination, top"]')
    expect(top.get('p').text()).toBe('Page 2 of 3')
    expect(top.get('a[aria-label="Previous page"]').attributes('href')).toBe(
      '/watchlist?sort=title',
    )
    expect(top.get('a[aria-label="Next page"]').attributes('href')).toBe(
      '/watchlist?sort=title&page=3',
    )
    expect(wrapper.get('nav[aria-label="Pagination, bottom"] p').text()).toBe(
      'Showing 51–100 of 120',
    )
    expect(wrapper.findAll('nav').map((n) => n.attributes('aria-label'))).toContain(
      'Pagination, top',
    )
    const html = wrapper.html()
    expect(html.indexOf('Pagination, top')).toBeLessThan(html.indexOf('<table'))
    expect(html.indexOf('<table')).toBeLessThan(html.indexOf('Pagination, bottom'))
    await expectNoA11yViolations(wrapper.element)
  })

  it('has no top pager when everything fits on one page', async () => {
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    expect(wrapper.find('nav[aria-label="Pagination, top"]').exists()).toBe(false)
    expect(wrapper.find('nav[aria-label="Pagination, bottom"]').exists()).toBe(true)
  })

  it('disables Previous at the top on the first page', async () => {
    mocked.listFilms.mockResolvedValue(listing(films, 120, 1))
    const { wrapper } = await mountWithApp(WatchlistView, '/watchlist')
    const top = wrapper.get('nav[aria-label="Pagination, top"]')
    expect(top.get('button[aria-label="Previous page"]').attributes('disabled')).toBeDefined()
    expect(top.get('a[aria-label="Next page"]').attributes('href')).toBe('/watchlist?page=2')
  })
})
