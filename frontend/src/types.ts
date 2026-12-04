export type TmdbMediaType = 'movie' | 'tv'

export type TmdbStatus = 'pending' | 'matched' | 'ambiguous' | 'not_found' | 'error'

export interface Named {
  id: number
  name: string
}

export interface Film {
  id: number
  title: string
  releaseYear: number | null
  letterboxdUrl: string | null
  addedAt: string
  watchedAt: string | null
  tmdb: { id: number | null; mediaType: TmdbMediaType; status: TmdbStatus; syncedAt: string | null }
  originalTitle: string | null
  tagline: string | null
  overview: string | null
  runtimeMinutes: number | null
  voteAverage: number | null
  voteCount: number | null
  posterPath: string | null
  backdropPath: string | null
  countries: string[]
  genres: Named[]
  directors: Named[]
  cast: Named[]
}

export interface FilmPage {
  items: Film[]
  total: number
  page: number
  pageSize: number
}

export interface ListParams {
  q?: string
  watched?: 'true' | 'false' | 'all'
  tmdbStatus?: TmdbStatus
  addedYear?: number
  sort?: 'added_at' | 'release_year' | 'title'
  order?: 'asc' | 'desc'
  page?: number
  pageSize?: number
}

export interface RandomParams {
  yearFrom?: number
  yearTo?: number
  genre?: number
  country?: string
  maxRuntime?: number
  addedYear?: number
}

export interface FilmInput {
  title: string
  releaseYear?: number | null
  letterboxdUrl?: string | null
  addedAt?: string
}

export interface FilmPatch extends Partial<FilmInput> {
  watched?: boolean
  tmdbId?: number
  tmdbMediaType?: TmdbMediaType
}

export interface ImportedFilmRef {
  id: number
  title: string
  releaseYear: number | null
}

export interface RemovedFilmRef extends ImportedFilmRef {
  watched: boolean
}

export type ImportSource = 'letterboxd' | 'imdb'

export interface ImportReport {
  source: ImportSource
  applied: boolean
  inserted: number
  updated: number
  unchanged: number
  skipped: { line: number; title: string; releaseYear: number | null; existing: ImportedFilmRef }[]
  removed: RemovedFilmRef[]
  keptWatched: ImportedFilmRef[]
  rejected: { line: number; reason: string }[]
  removalToken?: string
  requiresLargeRemovalConfirmation: boolean
}

export interface ImportCheckOptions {
  /** Also delete watched films that are not in the file. */
  deleteWatched?: boolean
}

export interface ApplyImportOptions extends ImportCheckOptions {
  removalToken?: string
  confirmLargeRemoval?: boolean
}

/** What the last finished TMDB check did; `stopped` is set when it ended early. */
export interface TmdbCheckSummary {
  matched: number
  notFound: number
  ambiguous: number
  error: number
  unreachable: number
  stopped: 'token' | 'tmdb' | null
  finishedAt: string
}

export interface TmdbCheck {
  enabled: boolean
  running: boolean
  total: number
  done: number
  lastRun: TmdbCheckSummary | null
}
