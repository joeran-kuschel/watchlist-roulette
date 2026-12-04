// Runs against a real PostgreSQL, for behavior pg-mem does not implement.
// Start one and set TEST_DATABASE_URL, e.g.:
//   docker run --rm -d -p 55432:5432 -e POSTGRES_PASSWORD=test postgres:17-alpine
//   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/postgres npm test
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPool } from '../src/config/database.js'
import { addedYears, createFilm, getFilm, listFilms, randomFilm } from '../src/models/film.js'
import { createEnricher } from '../src/tmdb/enricher.js'
import { HEADER, testApp } from './helpers/app.js'

const url = process.env.TEST_DATABASE_URL
const migrationsDir = join(import.meta.dirname, '../migrations')

describe.skipIf(!url)('real PostgreSQL', () => {
  const pool = new pg.Pool({ connectionString: url })
  afterAll(() => pool.end())

  beforeEach(async () => {
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
    for (const file of readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort()) {
      await pool.query(readFileSync(join(migrationsDir, file), 'utf8'))
    }
    setPool(pool)
  })

  const search = async (q: string) =>
    (
      await listFilms({ q, watched: 'all', sort: 'title', order: 'asc', page: 1, pageSize: 50 })
    ).items.map((f) => f.title)

  it('treats % and _ in the title search as plain characters', async () => {
    await createFilm({ title: '100% Gamma_x' })
    await createFilm({ title: 'Alpha' })
    expect(await search('%')).toEqual(['100% Gamma_x'])
    expect(await search('_x')).toEqual(['100% Gamma_x'])
    expect(await search('a_p')).toEqual([])
  })

  it('filters by the year added and lists the years', async () => {
    await createFilm({ title: 'Old', addedAt: '2020-12-31' })
    await createFilm({ title: 'First', addedAt: '2021-01-01' })
    await createFilm({ title: 'Last', addedAt: '2021-12-31' })
    await createFilm({ title: 'New', addedAt: '2022-01-01' })
    const page = { watched: 'all', sort: 'title', order: 'asc', page: 1, pageSize: 50 } as const
    const titles = async (addedYear: number) =>
      (await listFilms({ ...page, addedYear })).items.map((f) => f.title)
    expect(await titles(2021)).toEqual(['First', 'Last'])
    expect(await titles(2019)).toEqual([])
    expect((await randomFilm({ addedYear: 2022 })).title).toBe('New')
    expect(await addedYears({ watched: 'all' })).toEqual([2022, 2021, 2020])
  })

  it('returns genres, dates and countries in their real types', async () => {
    const { id } = await createFilm({ title: 'Joy', addedAt: '2020-01-12' })
    await pool.query(
      `UPDATE films SET countries = ARRAY['US','GB'], vote_average = 7.5 WHERE id = $1`,
      [id],
    )
    const [film] = (
      await listFilms({ watched: 'all', sort: 'title', order: 'asc', page: 1, pageSize: 5 })
    ).items
    expect(film).toMatchObject({ addedAt: '2020-01-12', countries: ['US', 'GB'], voteAverage: 7.5 })
  })

  it('enforces the title, link and rating constraints', async () => {
    await expect(pool.query(`INSERT INTO films (title) VALUES ('   ')`)).rejects.toThrow(
      /check constraint/,
    )
    await expect(
      pool.query(`INSERT INTO films (title, letterboxd_url) VALUES ('A', 'ftp://x')`),
    ).rejects.toThrow(/check constraint/)
  })

  it('rolls back the whole import when a statement fails halfway', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await pool.query(`ALTER TABLE films ADD CONSTRAINT no_film_3 CHECK (title <> 'Film 3')`)
    const csv = `${HEADER}2020-01-01,Film 2,2000,https://boxd.it/2\n2020-01-01,Film 3,2000,https://boxd.it/3\n`
    const res = await testApp().post('/api/films/import').attach('file', Buffer.from(csv), 'w.csv')
    expect(res.status).toBe(500)
    expect((await pool.query('SELECT count(*) FROM films')).rows[0].count).toBe('0')
  })

  it('stores TMDB data, genres, credits and countries', async () => {
    const { id } = await createFilm({ title: 'Joy', releaseYear: 2015 })
    const client = {
      searchMovie: async () => [
        { id: 100, title: 'Joy', original_title: 'Joy', release_date: '2015-12-25' },
      ],
      getTv: async () => null,
      getMovie: async () => ({
        id: 100,
        title: 'Joy',
        original_title: 'Joy',
        runtime: 124,
        vote_average: 6.6,
        genres: [{ id: 18, name: 'Drama' }],
        production_countries: [{ iso_3166_1: 'US' }, { iso_3166_1: 'GB' }],
        credits: {
          cast: [{ id: 1, name: 'First', order: 0 }],
          crew: [{ id: 9, name: 'Dir', job: 'Director' }],
        },
      }),
    }
    await createEnricher(client, { delayMs: 0 }).trigger()
    expect(await getFilm(id)).toMatchObject({
      tmdb: { id: 100, status: 'matched' },
      countries: ['US', 'GB'],
      voteAverage: 6.6,
      genres: [{ id: 18, name: 'Drama' }],
      directors: [{ id: 9, name: 'Dir' }],
      cast: [{ id: 1, name: 'First' }],
    })
  })
  describe('values that fit the API schema but not the column type', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it('answers 400, not 500, for a TMDB id above the INTEGER range', async () => {
      const { id } = await createFilm({ title: 'Joy' })
      const res = await testApp()
        .patch(`/api/films/${id}`)
        .send({ tmdbId: 2 ** 31 })
      expect(res.status).toBe(400)
    })

    it('answers 400, not 500, for a genre filter above the INTEGER range', async () => {
      await createFilm({ title: 'Joy' })
      expect((await testApp().get(`/api/films?genre=${2 ** 31}`)).status).toBe(400)
      expect((await testApp().get(`/api/films/random?genre=${2 ** 31}`)).status).toBe(400)
    })

    it('answers 404 or 400, not 500, for a maxRuntime above the SMALLINT range', async () => {
      await createFilm({ title: 'Joy' })
      expect([400, 404]).toContain(
        (await testApp().get('/api/films/random?maxRuntime=100000')).status,
      )
    })

    it('answers 404, not 500, for a film id above the BIGINT range', async () => {
      expect((await testApp().get('/api/films/9007199254740991')).status).toBe(404)
    })

    it('rejects an added date in year 0000 with 400, not 500', async () => {
      expect(
        (await testApp().post('/api/films').send({ title: 'A', addedAt: '0000-01-01' })).status,
      ).toBe(400)
    })
  })

  it('never answers 500 and never duplicates a film when the same file is imported twice at once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const csv = `${HEADER}2020-01-01,Film 1,2000,https://boxd.it/1\n`
    const send = () => testApp().post('/api/films/import').attach('file', Buffer.from(csv), 'w.csv')
    const results = await Promise.all([send(), send()])
    for (const { status } of results) expect([200, 409]).toContain(status)
    expect((await pool.query('SELECT count(*) FROM films')).rows[0].count).toBe('1')
  })

  describe('import removals with watched films', () => {
    const csv = `${HEADER}2020-01-01,Film 1,2000,https://boxd.it/1\n2020-01-02,Film 2,2002,https://boxd.it/2\n`
    const planFor = (id: number, watched: boolean) => ({
      toInsert: [],
      toUpdate: [],
      toSkip: [],
      unchanged: 0,
      keptWatched: [],
      removableCount: 1,
      toRemove: [
        {
          id,
          title: 'Film 2',
          releaseYear: 2002,
          letterboxdUrl: 'https://boxd.it/2',
          addedAt: '2020-01-02',
          watched,
        },
      ],
    })
    const seed = async () => {
      await testApp().post('/api/films/import').attach('file', Buffer.from(csv), 'w.csv')
      return Number((await pool.query(`SELECT id FROM films WHERE title = 'Film 2'`)).rows[0].id)
    }
    const count = async () => (await pool.query('SELECT count(*) FROM films')).rows[0].count

    it('deletes a film planned as watched, but keeps one planned as unwatched that was marked watched since', async () => {
      const { applyPlan } = await import('../src/models/filmImport.js')
      const id = await seed()
      await pool.query('UPDATE films SET watched_at = now() WHERE id = $1', [id])
      await applyPlan(planFor(id, false), pool)
      expect(await count()).toBe('2')
      await applyPlan(planFor(id, true), pool)
      expect(await count()).toBe('1')
    })

    it('deletes a watched film through the API with deleteWatched and the preview token', async () => {
      const id = await seed()
      await pool.query('UPDATE films SET watched_at = now() WHERE id = $1', [id])
      const file = Buffer.from(`${HEADER}2020-01-01,Film 1,2000,https://boxd.it/1\n`)
      const preview = await testApp()
        .post('/api/films/import?dryRun=true')
        .field('deleteWatched', 'true')
        .attach('file', file, 'w.csv')
      const res = await testApp()
        .post('/api/films/import')
        .field('deleteWatched', 'true')
        .field('removalToken', preview.body.removalToken)
        .attach('file', file, 'w.csv')
      expect(res.status).toBe(200)
      expect(await count()).toBe('1')
    })
  })

  describe('TMDB media type (migration 003)', () => {
    const insert = (title: string, type: string) =>
      pool.query(`INSERT INTO films (title, tmdb_id, tmdb_media_type) VALUES ($1, 5, $2)`, [
        title,
        type,
      ])

    it('lets a movie and a TV show share a TMDB id but not two films of the same type', async () => {
      await insert('A movie', 'movie')
      await insert('A show', 'tv')
      await expect(insert('Another movie', 'movie')).rejects.toMatchObject({ code: '23505' })
      await expect(insert('Another show', 'tv')).rejects.toMatchObject({ code: '23505' })
    })

    it('no longer has the old single-column unique constraint and rejects unknown types', async () => {
      const { rows } = await pool.query(
        `SELECT conname FROM pg_constraint WHERE conrelid = 'films'::regclass AND contype = 'u' ORDER BY conname`,
      )
      expect(rows.map((r) => r.conname)).not.toContain('films_tmdb_id_key')
      expect(rows.map((r) => r.conname)).toContain('films_tmdb_media_type_id_key')
      await expect(insert('Book', 'book')).rejects.toMatchObject({ code: '23514' })
    })

    it('applies to a database that already holds matched films and keeps them as movies', async () => {
      await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
      const files = readdirSync(migrationsDir)
        .filter((f) => f.endsWith('.sql'))
        .sort()
      for (const file of files.filter((f) => f < '003'))
        await pool.query(readFileSync(join(migrationsDir, file), 'utf8'))
      await pool.query(
        `INSERT INTO films (title, tmdb_id, tmdb_status) VALUES ('Joy', 262543, 'matched'), ('Plain', NULL, 'pending')`,
      )
      for (const file of files.filter((f) => f >= '003'))
        await pool.query(readFileSync(join(migrationsDir, file), 'utf8'))
      const { rows } = await pool.query(
        `SELECT title, tmdb_id, tmdb_media_type FROM films ORDER BY id`,
      )
      expect(rows).toEqual([
        { title: 'Joy', tmdb_id: 262543, tmdb_media_type: 'movie' },
        { title: 'Plain', tmdb_id: null, tmdb_media_type: 'movie' },
      ])
    })

    it('answers 409, not 500, when two films get the same show id by PATCH', async () => {
      const a = await createFilm({ title: 'A' })
      const b = await createFilm({ title: 'B' })
      await testApp().patch(`/api/films/${a.id}`).send({ tmdbId: 5, tmdbMediaType: 'tv' })
      const res = await testApp()
        .patch(`/api/films/${b.id}`)
        .send({ tmdbId: 5, tmdbMediaType: 'tv' })
      expect(res.status).toBe(409)
    })
  })
})
