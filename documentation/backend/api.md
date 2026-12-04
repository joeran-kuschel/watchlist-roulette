# API

JSON over HTTP, under `/api`. There is no login: the API is only reachable from the local machine in the Compose setup.

Errors have the form `{ "error": "message" }`; validation errors (`400`) add `issues: [{ path, message }]`. Unexpected errors answer `500` without details.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | `{ "status": "ok" }` if the database answers |
| GET | `/api/films` | List films |
| POST | `/api/films` | Add a film |
| GET | `/api/films/:id` | One film |
| PATCH | `/api/films/:id` | Edit a film, mark it watched or unwatched, set its TMDB id |
| DELETE | `/api/films/:id` | Delete a film (`204`) |
| GET | `/api/films/random` | Pick a random unwatched film |
| GET | `/api/films/:id/poster` | The film's poster image, see [TMDB enrichment](tmdb-enrichment.md#posters) |
| POST | `/api/films/import` | Import a CSV, see [CSV import](csv-import.md) |
| POST | `/api/films/:id/tmdb-lookup` | Look one film up on TMDB now and answer with the film (`200`; `404` unknown film; `503` without a TMDB token; `502` if TMDB is unreachable or rejects the token). See [TMDB enrichment](tmdb-enrichment.md#looking-up-one-film) |
| POST | `/api/tmdb/sync` | Start a TMDB run that also retries films in `error`. Optional JSON body `{ "includeUnmatched": true }` also retries films that were `not_found` or `ambiguous` and have no TMDB id (default `false`). `202 { "started": true }`; `400` for an invalid body; `503` without a TMDB token |
| GET | `/api/tmdb/sync` | Progress of the run: `{ enabled, running, total, done, lastRun }`. Works without a token (`enabled: false`). See [TMDB enrichment](tmdb-enrichment.md#checking-again) |

## A film

```json
{
  "id": 1, "title": "Joy", "releaseYear": 2015, "letterboxdUrl": "https://boxd.it/8kEU",
  "addedAt": "2020-01-12", "watchedAt": null,
  "tmdb": { "id": 262543, "mediaType": "movie", "status": "matched", "syncedAt": "2026-10-11T12:00:00.000Z" },
  "originalTitle": "Joy", "tagline": "…", "overview": "…", "runtimeMinutes": 124,
  "voteAverage": 6.6, "voteCount": 4000, "posterPath": "/p.jpg", "backdropPath": "/b.jpg",
  "countries": ["US"], "genres": [{ "id": 18, "name": "Drama" }],
  "directors": [{ "id": 9, "name": "…" }], "cast": [{ "id": 1, "name": "…" }]
}
```

## `GET /api/films`

Query parameters, all optional: `q` (title contains, case-insensitive), `watched` (`true`, `false`, `all`; default `all`), `genre` (TMDB genre id), `tmdbStatus`, `addedYear` (the year the film was added to the watchlist, 1970 to 2100), `sort` (`added_at`, `release_year`, `title`; default `added_at`), `order` (`asc`, `desc`; default `desc`), `page` (default 1), `pageSize` (default 50, max 200). Films without a value sort last.

Answer: `{ items, total, page, pageSize }`.

## `POST /api/films`

Body: `title` (required), `releaseYear`, `letterboxdUrl` (http/https), `addedAt` (`YYYY-MM-DD`). Unknown fields are rejected. Answers `201`; `409` if the link exists.

## `PATCH /api/films/:id`

Any of: `title`, `releaseYear` (or `null`), `letterboxdUrl` (or `null`), `addedAt`, `watched` (`true` sets `watchedAt` unless already set, `false` clears it), `tmdbId`, `tmdbMediaType` (`movie` or `tv`; needs a `tmdbId`). At least one field is required.

Setting `tmdbId` puts the film back to `pending` and starts a TMDB run that loads this id's data. Without `tmdbMediaType` the id is a movie's, also for a film that was a TV show before. `409` if another film already has that id for that media type; the same number as a movie and as a show can both be on the list.

## `GET /api/films/added-years`

The years in which films were added to the watchlist, newest first, each once: `{ "years": [2024, 2021] }`. Only years from 1970 to 2100 are listed, the range `addedYear` accepts. Optional `watched` (`true`, `false`, `all`; default `all`) counts only watched or unwatched films, the same way as in `GET /api/films`. It feeds the "Year added" lists of the watchlist and the roulette. An invalid `watched` answers `400`.

## `GET /api/films/random`

Query parameters, all optional: `yearFrom`, `yearTo`, `genre`, `country` (ISO code, e.g. `US`), `maxRuntime` (minutes), `addedYear` (the year the film was added to the watchlist, 1970 to 2100). Only unwatched films are drawn; films without the filtered data (for example no runtime yet) are left out when that filter is set. Answers `404` with a message when nothing matches.

## Limits and protection

JSON bodies up to 100 kB (`413` above); CSV uploads up to 5 MB and 20,000 rows (`413` above). CORS: only the origins in `CORS_ORIGIN` may call the API from a browser.

A web page on another site can submit a form to `localhost` without any CORS check, so every write (POST, PATCH, DELETE) that carries an `Origin` header must come from an origin in `CORS_ORIGIN`; otherwise the answer is `403` and nothing changes. Requests without an `Origin` header (curl, scripts) are not affected. Reads are not restricted.

Rate limit: `/health` and every `/api` route share a budget of 600 requests per minute. Above it the answer is `429` with `{ "error": ... }`; the `Retry-After` header says how many seconds to wait. The limit is checked before the origin check, so writes from a foreign origin also use up the budget and get `429` instead of `403` once it is gone. Behind nginx all requests come from the proxy, so the budget is shared by everyone; that suits a single user. A page of up to 200 films loads at most 200 posters, and the Kubernetes probes use a few requests per minute.

Who can reach the API: it has no login, so the deployment keeps the backend away from direct callers. In Docker Compose the backend port is not published (only `docker-compose.dev.yml` publishes it on `127.0.0.1:3000`, for development). On Kubernetes the Ingress has no route to the backend and a network policy lets only the frontend pods reach it. `/health` is reachable through the frontend's address too (`/health` on port 8080 or `watchlist.local`), and counts against the rate limit like any other request. Both leave the frontend's `/api` open to whoever can open the app, so this is not access control; see [Docker](docker.md) and [Kubernetes](kubernetes.md) for the limits.
