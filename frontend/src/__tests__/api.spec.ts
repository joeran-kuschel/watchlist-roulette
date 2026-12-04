import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  applyImport,
  createFilm,
  deleteFilm,
  describeError,
  getAddedYears,
  getFilm,
  getTmdbCheck,
  listFilms,
  lookupFilmOnTmdb,
  posterUrl,
  previewImport,
  randomFilm,
  startTmdbCheck,
  updateFilm,
} from '../api'

const respond = (body: unknown, status = 200) =>
  Promise.resolve(new Response(body === undefined ? null : JSON.stringify(body), { status }))

const fetchMock = vi.fn<typeof fetch>()
vi.stubGlobal('fetch', fetchMock)

afterEach(() => fetchMock.mockReset())

describe('api requests', () => {
  it('builds the query string and skips empty values', async () => {
    fetchMock.mockReturnValue(respond({ items: [], total: 0, page: 1, pageSize: 50 }))
    await listFilms({ q: 'stalker', watched: 'false', page: 2, sort: undefined })
    expect(fetchMock).toHaveBeenCalledWith('/api/films?q=stalker&watched=false&page=2', undefined)
  })

  it('sends the TMDB status as tmdbStatus', async () => {
    fetchMock.mockReturnValue(respond({ items: [], total: 0, page: 1, pageSize: 50 }))
    await listFilms({ tmdbStatus: 'not_found' })
    expect(fetchMock).toHaveBeenCalledWith('/api/films?tmdbStatus=not_found', undefined)
  })

  it('sends addedYear to the list and to the random pick', async () => {
    fetchMock.mockImplementation(() => respond({ items: [], total: 0, page: 1, pageSize: 50 }))
    await listFilms({ addedYear: 2021 })
    expect(fetchMock).toHaveBeenLastCalledWith('/api/films?addedYear=2021', undefined)
    await randomFilm({ addedYear: 2021 })
    expect(fetchMock.mock.lastCall?.[0]).toBe('/api/films/random?addedYear=2021')
  })

  it('asks for the added years of all films by default', async () => {
    fetchMock.mockReturnValue(respond({ years: [2022, 2020] }))
    expect(await getAddedYears()).toEqual({ years: [2022, 2020] })
    expect(fetchMock).toHaveBeenCalledWith('/api/films/added-years?watched=all', undefined)
  })

  it('asks for the added years of unwatched films', async () => {
    fetchMock.mockReturnValue(respond({ years: [] }))
    await getAddedYears('false')
    expect(fetchMock).toHaveBeenCalledWith('/api/films/added-years?watched=false', undefined)
  })

  it('rejects with the backend status when the years cannot be loaded', async () => {
    fetchMock.mockReturnValue(respond({ error: 'Boom' }, 500))
    await expect(getAddedYears()).rejects.toMatchObject({ status: 500 })
  })

  it('sends no query string without parameters', async () => {
    fetchMock.mockReturnValue(respond({}))
    await randomFilm()
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/films/random')
  })

  it('passes the random filters', async () => {
    fetchMock.mockReturnValue(respond({}))
    await randomFilm({ yearFrom: 1990, country: 'JP', maxRuntime: 90 })
    expect(fetchMock.mock.calls[0]![0]).toBe(
      '/api/films/random?yearFrom=1990&country=JP&maxRuntime=90',
    )
  })

  it('gets one film', async () => {
    fetchMock.mockReturnValue(respond({ id: 4 }))
    expect(await getFilm(4)).toEqual({ id: 4 })
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/films/4')
  })

  it('posts and patches JSON', async () => {
    fetchMock.mockReturnValue(respond({ id: 1 }, 201))
    await createFilm({ title: 'Joy' })
    await updateFilm(1, { watched: true })
    const [create, patch] = fetchMock.mock.calls
    expect(create![1]).toMatchObject({ method: 'POST', body: '{"title":"Joy"}' })
    expect(create![1]!.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(patch![0]).toBe('/api/films/1')
    expect(patch![1]).toMatchObject({ method: 'PATCH', body: '{"watched":true}' })
  })

  it('posts a TMDB look-up without a body and returns the film', async () => {
    fetchMock.mockReturnValue(respond({ id: 4, title: 'Joy' }))
    await expect(lookupFilmOnTmdb(4)).resolves.toMatchObject({ id: 4 })
    expect(fetchMock).toHaveBeenCalledWith('/api/films/4/tmdb-lookup', { method: 'POST' })
  })

  it.each([502, 503])(
    'keeps the message the server sent with a %s look-up answer',
    async (status) => {
      fetchMock.mockReturnValue(
        respond({ error: 'TMDB could not be reached. Try again later.' }, status),
      )
      await expect(lookupFilmOnTmdb(4)).rejects.toMatchObject({
        status,
        message: 'TMDB could not be reached. Try again later.',
      })
    },
  )

  it('reports an unreachable server on a look-up as status 0', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(lookupFilmOnTmdb(4)).rejects.toMatchObject({ status: 0 })
  })

  it.each([true, false])(
    'starts a TMDB check with includeUnmatched %s as JSON',
    async (includeUnmatched) => {
      fetchMock.mockReturnValue(respond({ started: true }, 202))
      await expect(startTmdbCheck(includeUnmatched)).resolves.toEqual({ started: true })
      const [url, init] = fetchMock.mock.calls[0]!
      expect(url).toBe('/api/tmdb/sync')
      expect(init).toMatchObject({ method: 'POST' })
      expect(JSON.parse(String(init!.body))).toEqual({ includeUnmatched })
      expect(new Headers(init!.headers).get('Content-Type')).toBe('application/json')
    },
  )

  it('keeps the code and message when starting a TMDB check is refused', async () => {
    fetchMock.mockReturnValue(
      respond({ error: 'TMDB is not configured.', code: 'tmdb_unavailable' }, 503),
    )
    await expect(startTmdbCheck(true)).rejects.toMatchObject({
      status: 503,
      code: 'tmdb_unavailable',
      message: 'TMDB is not configured.',
    })
  })

  it('reads the state of the TMDB check with a GET', async () => {
    const check = { enabled: true, running: false, total: 0, done: 0, lastRun: null }
    fetchMock.mockReturnValue(respond(check))
    await expect(getTmdbCheck()).resolves.toEqual(check)
    expect(fetchMock).toHaveBeenCalledWith('/api/tmdb/sync', undefined)
  })

  it('reports an unreachable server when reading the TMDB check as status 0', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(getTmdbCheck()).rejects.toMatchObject({ status: 0 })
  })

  it('treats 204 as success without a body', async () => {
    fetchMock.mockReturnValue(respond(undefined, 204))
    await expect(deleteFilm(3)).resolves.toBeUndefined()
    expect(fetchMock.mock.calls[0]![1]).toEqual({ method: 'DELETE' })
  })
})

describe('api errors', () => {
  it('throws an ApiError with status, message, code and issues', async () => {
    fetchMock.mockReturnValue(
      respond(
        { error: 'Invalid request', code: 'x', issues: [{ path: ['title'], message: 'Required' }] },
        400,
      ),
    )
    const error = await createFilm({ title: '' }).catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 400,
      message: 'Invalid request',
      code: 'x',
      issues: [{ path: ['title'], message: 'Required' }],
    })
  })

  it('uses status 0 when the server cannot be reached', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    const error = await listFilms().catch((e) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(0)
  })

  it('copes with an error answer that is not JSON', async () => {
    fetchMock.mockReturnValue(Promise.resolve(new Response('<html>', { status: 502 })))
    const error = await listFilms().catch((e) => e)
    expect(error).toMatchObject({ status: 502, message: 'Something went wrong', issues: [] })
  })

  it('describes errors for the user', () => {
    expect(describeError(new ApiError(0, 'x'))).toMatch(/Can't reach the server/)
    expect(describeError(new ApiError(500, 'Internal server error'))).toMatch(
      /server had a problem/,
    )
    expect(describeError(new ApiError(404, 'Film not found'))).toBe('Film not found')
    expect(describeError(new Error('boom'))).toBe('Something went wrong.')
  })
})

describe('import requests', () => {
  const file = new File(['a,b'], 'watchlist.csv', { type: 'text/csv' })

  it('previews with dryRun and the file as multipart field "file"', async () => {
    fetchMock.mockReturnValue(respond({ applied: false }))
    await previewImport(file)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe('/api/films/import?dryRun=true')
    expect(init!.method).toBe('POST')
    expect((init!.body as FormData).get('file')).toBe(file)
    expect(init!.headers).toBeUndefined()
  })

  it('sends deleteWatched with the check and with the import, only when it is set', async () => {
    fetchMock.mockReturnValue(respond({ applied: false }))
    await previewImport(file, { deleteWatched: true })
    expect((fetchMock.mock.calls[0]![1]!.body as FormData).get('deleteWatched')).toBe('true')
    await applyImport(file, { removalToken: 'tok', deleteWatched: true })
    expect((fetchMock.mock.calls[1]![1]!.body as FormData).get('deleteWatched')).toBe('true')
    await previewImport(file, { deleteWatched: false })
    expect((fetchMock.mock.calls[2]![1]!.body as FormData).has('deleteWatched')).toBe(false)
  })

  it('applies with the removal token and the large-removal confirmation', async () => {
    fetchMock.mockReturnValue(respond({ applied: true }))
    await applyImport(file, { removalToken: 'tok', confirmLargeRemoval: true })
    const body = fetchMock.mock.calls[0]![1]!.body as FormData
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/films/import')
    expect(body.get('removalToken')).toBe('tok')
    expect(body.get('confirmLargeRemoval')).toBe('true')
  })

  it('leaves the optional fields out when not given', async () => {
    fetchMock.mockReturnValue(respond({ applied: true }))
    await applyImport(file)
    const body = fetchMock.mock.calls[0]![1]!.body as FormData
    expect(body.has('removalToken')).toBe(false)
    expect(body.has('confirmLargeRemoval')).toBe(false)
    expect(body.has('deleteWatched')).toBe(false)
  })
})

describe('posterUrl', () => {
  it('points at the backend, not at TMDB', () => {
    expect(posterUrl(7)).toBe('/api/films/7/poster')
  })
})

describe('api: edge cases', () => {
  it('keeps 0 in the query string but drops null, undefined and empty text', async () => {
    fetchMock.mockReturnValue(respond({ items: [], total: 0, page: 1, pageSize: 50 }))
    await listFilms({ page: 0, q: '', watched: undefined } as never)
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/films?page=0')
    fetchMock.mockReturnValue(respond({}))
    await randomFilm({ genre: null, yearFrom: 1990 } as never)
    expect(fetchMock.mock.calls[1]![0]).toBe('/api/films/random?yearFrom=1990')
  })

  it('encodes a search with &, #, spaces and non-ASCII characters', async () => {
    fetchMock.mockReturnValue(respond({ items: [], total: 0, page: 1, pageSize: 50 }))
    await listFilms({ q: 'Cléo & Co #1' })
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/films?q=Cl%C3%A9o+%26+Co+%231')
  })

  it('throws a 404 from the random endpoint, which the roulette treats as empty', async () => {
    fetchMock.mockReturnValue(respond({ error: 'No unwatched film matches' }, 404))
    await expect(randomFilm()).rejects.toMatchObject({
      status: 404,
      message: 'No unwatched film matches',
    })
  })

  it('throws a 404 with the backend message for a missing film', async () => {
    fetchMock.mockReturnValue(respond({ error: 'Film not found' }, 404))
    await expect(getFilm(99)).rejects.toMatchObject({
      status: 404,
      message: 'Film not found',
      issues: [],
    })
  })

  it('throws on a failed delete instead of treating it as success', async () => {
    fetchMock.mockReturnValue(respond({ error: 'Film not found' }, 404))
    await expect(deleteFilm(99)).rejects.toBeInstanceOf(ApiError)
  })

  it('reports an import that the backend rejects, with its code', async () => {
    fetchMock.mockReturnValue(respond({ error: 'Missing column: Name', code: 'bad_csv' }, 400))
    const error = await previewImport(new File(['x'], 'a.csv')).catch((e) => e)
    expect(error).toMatchObject({ status: 400, message: 'Missing column: Name', code: 'bad_csv' })
  })

  it('reports a 409 on import (the list changed since the check)', async () => {
    fetchMock.mockReturnValue(respond({ error: 'Stale token' }, 409))
    await expect(
      applyImport(new File(['x'], 'a.csv'), { removalToken: 't' }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it('reports a failed upload as unreachable', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(applyImport(new File(['x'], 'a.csv'))).rejects.toMatchObject({ status: 0 })
  })

  it('sends no init for GET requests', async () => {
    fetchMock.mockReturnValue(respond({}))
    await getFilm(1)
    expect(fetchMock.mock.calls[0]![1]).toBeUndefined()
  })
})
