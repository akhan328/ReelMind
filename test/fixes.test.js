// One test for each bug that was fixed, so none of them can quietly come back.
// Run with: npm test

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fetchDetails } from '../src/api/tmdb.js'
import questions from '../src/data/questions.json' with { type: 'json' }
import {
  applyAnswer,
  applyHardFilter,
  attachDetails,
  candidates,
  explainPick,
  newGame,
  nextQuestion,
  refillQuery,
  scoreMovie,
} from '../src/engine/engine.js'
import { THEME_GROUPS, traitLabel } from '../src/engine/traits.js'
import themes from '../src/data/themes.json' with { type: 'json' }

const YES = 1
const PROBABLY = 0.5
const DONT_KNOW = 0
const PROBABLY_NOT = -0.5
const NO = -1

const question = (id) => questions.find((q) => q.id === id)

let lastId = 0
const movie = (fields) => ({
  id: ++lastId,
  title: `Movie ${lastId}`,
  genre_ids: [18],
  vote_average: 7,
  vote_count: 3000,
  popularity: 1,
  original_language: 'en',
  release_date: '2016-01-01',
  ...fields,
})

// answers: [question id, answer, the [movie] it asks about, movies TMDB recommends for it]
function play(movies, answers) {
  let game = newGame(movies)
  for (const [id, value, about, recommended = []] of answers) {
    const ref = about ? game.pool.find((m) => m.id === about.id) : null
    game = applyAnswer(game, { question: question(id), ref, text: '' }, value, recommended)
    game = applyHardFilter(game, question(id), value)
  }
  return game
}

describe('questions', () => {
  const mixed = ['en', 'ko', 'ja', 'fr', 'es', 'hi'].flatMap((original_language) =>
    [1975, 1985, 1995, 2005, 2012, 2017, 2022].flatMap((year) =>
      [[18], [16, 14], [16, 35], [27], [35]].map((genre_ids) =>
        movie({ original_language, release_date: `${year}-01-01`, genre_ids }),
      ),
    ),
  )
  // With only this question left to ask, does it get asked?
  const canAsk = (answers, id) => {
    const menu = [...answers.map(([asked]) => question(asked)), question(id)]
    return nextQuestion(play(mixed, answers), menu)?.question.id === id
  }

  const cases = [
    // [answers so far, never asked now, still fine to ask]
    [[['animated', NO], ['foreign', YES]], ['anime'], ['korean', 'japanese']],
    [[['foreign', YES], ['spanish', YES]], ['hindi', 'korean', 'anime'], ['laugh']],
    [[['foreign', YES], ['korean', NO]], [], ['japanese', 'hindi']],
    [[['animated', YES], ['anime', YES]], ['foreign', 'korean'], ['laugh']],
    [[['recent', YES]], ['classic'], ['2020s']],
    [[['classic', YES], ['80s', YES]], ['recent', '70s'], ['laugh']],
    [[['classic', PROBABLY]], [], ['recent', '80s']],
  ]
  for (const [answers, never, still] of cases) {
    test(`fit the earlier answers: ${answers.map(([id, value]) => `${id} ${value}`).join(', ')}`, () => {
      for (const id of never) assert.equal(canAsk(answers, id), false, `asks "${id}"`)
      for (const id of still) assert.equal(canAsk(answers, id), true, `never asks "${id}"`)
    })
  }
})

describe('grouped questions', () => {
  const tagged = (...names) =>
    movie({ genre_ids: [27], details: { runtime: 0, certification: '', keywordIds: names.map((id) => Object.values(themes[id].keywords)[0]), inCollection: false, budget: 0 } })
  const pool = [tagged('zombie'), tagged('zombie'), tagged('vampire'), tagged('heist'), tagged(), tagged()]
  const next = (answers, menu) =>
    nextQuestion({ ...play(pool, answers), detailsLoaded: true }, menu.map(question))?.question.id

  test('a narrow question opens up only after a Yes to its group', () => {
    assert.equal(next([['scared', YES]], ['scared', 'zombies']), undefined)
    assert.equal(next([['scared', YES]], ['scared', 'creatures', 'zombies']), 'creatures')
    assert.equal(next([['scared', YES], ['creatures', YES]], ['scared', 'creatures', 'zombies']), 'zombies')
    assert.equal(next([['scared', YES], ['creatures', NO]], ['scared', 'creatures', 'zombies']), undefined)
  })

  test('a Yes to a group searches TMDB for all of its themes', () => {
    const { params, hints } = refillQuery(play(pool, [['creatures', YES]]), question('creatures'), YES)
    const searched = params.with_keywords.split('|').map(Number)
    for (const id of ['monster', 'zombie', 'vampire', 'aliens']) {
      for (const keyword of Object.values(themes[id].keywords)) assert.ok(searched.includes(keyword), `${id} ${keyword}`)
    }
    assert.deepEqual(hints, { 'group:creatures': 1 })
  })

  test('"scared?" comes sooner after "dark? Yes", and can still be asked without it', () => {
    const genres = [[27], [27], [28], [28], [53], [35]].map((genre_ids) => movie({ genre_ids }))
    const after = (value, ...menu) => nextQuestion(play(genres, [['dark', value]]), ['dark', ...menu].map(question), () => 0)?.question.id
    assert.equal(after(YES, 'laugh', 'scared'), 'scared')
    assert.equal(after(DONT_KNOW, 'laugh', 'scared'), 'laugh')
    assert.equal(after(DONT_KNOW, 'scared'), 'scared')
  })

  // Without this, "dark?" and "out of this world?" crowd these out and their fans get worse picks
  test('a No to "dark?" brings up love, comedy and "something different" sooner', () => {
    const genres = [[10749], [35], [37], [28], [12], [16], [10751], [18]].map((genre_ids) => movie({ genre_ids }))
    for (const id of ['love', 'laugh', 'something-different']) {
      const after = (value) => nextQuestion(play(genres, [['dark', value]]), ['dark', 'adventure', id].map(question), () => 0)?.question.id
      assert.equal(after(NO), id)
      assert.equal(after(DONT_KNOW), 'adventure')
    }
  })

  test('every parent question exists, and every theme in a group has its own question', () => {
    const ids = questions.map((q) => q.id)
    for (const q of questions) for (const p of [...(q.follows ?? []), ...(q.related ?? [])]) assert.ok(ids.includes(p.replace('!', '')), `${q.id} follows ${p}`)
    for (const [group, members] of Object.entries(THEME_GROUPS)) {
      const parent = questions.find((q) => q.traits?.[group])
      for (const id of members) assert.ok(questions.some((q) => q.traits?.[`theme:${id}`] && q.follows?.includes(parent.id)), id)
    }
  })
})

test('the first questions vary more from game to game than the later ones', () => {
  const pool = [[16, 35], [27, 53], [28, 878], [18, 10749], [35, 10751], [12, 14], [80, 9648], [18, 36]].flatMap((genre_ids) =>
    [1985, 2005, 2018].map((year) => movie({ genre_ids, release_date: `${year}-01-01` })),
  )
  const broad = questions.filter((q) => q.tier <= 2 && !q.slot) // open all along, so only the random pick changes
  const possible = (answers) => {
    const game = play(pool, answers)
    return new Set(Array.from({ length: 50 }, (_, i) => nextQuestion(game, broad, () => i / 50).question.id)).size
  }
  const start = [['trending', DONT_KNOW], ['cult', DONT_KNOW]]
  assert.ok(possible(start) > possible([...start, ['blockbuster', DONT_KNOW]]))
})

test('searches use only the years that fit every era answer', () => {
  const years = (...answers) => {
    const [id, value] = answers.at(-1)
    const { params } = refillQuery(play([movie()], answers), question(id), value)
    return [params['primary_release_date.gte'], params['primary_release_date.lte']]
  }
  assert.deepEqual(years(['classic', YES], ['80s', YES], ['scared', YES]), ['1980-01-01', '1989-12-31'])
  assert.deepEqual(years(['recent', YES], ['2020s', YES], ['scared', YES]), ['2020-01-01', undefined])
  assert.deepEqual(years(['recent', NO], ['2010s', YES]), ['2010-01-01', '2014-12-31'])
  assert.deepEqual(years(['classic', YES], ['scared', YES]), [undefined, '1989-12-31'])
  assert.deepEqual(years(['scared', YES]), [undefined, undefined])
})

describe('"like [movie]"', () => {
  const [liked, disliked, pick] = [movie({ title: 'Liked' }), movie({ title: 'Disliked' }), movie()]
  const inPool = (game, { id }) => game.pool.find((m) => m.id === id)

  test('"Similar to" names the movie you wanted, not the one you turned down', () => {
    const game = play([liked, disliked, pick], [
      ['like-movie', YES, liked, [pick]],
      ['like-movie', PROBABLY_NOT, disliked, [pick]],
    ])
    assert.equal(explainPick(game, inPool(game, pick))[0], 'Similar to Liked')
  })

  test('"Don\'t know" changes no scores', () => {
    const start = newGame([liked, pick])
    const game = play([liked, pick], [['like-movie', DONT_KNOW, liked]])
    for (const m of [liked, pick]) assert.equal(scoreMovie(game, inPool(game, m)), scoreMovie(start, inPool(start, m)))
  })
})

test('no two reasons on the result screen have the same name', () => {
  const labels = Object.keys(newGame([movie()]).pool[0].traits).map((trait) => traitLabel(trait))
  assert.deepEqual(labels.filter((label, i) => labels.indexOf(label) !== i), [])
})

describe('age ratings', () => {
  const rated = (certification) => movie({ details: { runtime: 110, certification, keywordIds: [], inCollection: false, budget: 0 } })
  const ratings = (game) => candidates(game).map((m) => m.details?.certification)

  test('a real rating wins over "NR" (not rated)', async (t) => {
    let release_dates
    t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ release_dates: { results: [{ iso_3166_1: 'US', release_dates }] } }),
    )
    const read = async (...listed) => {
      release_dates = listed.map((certification) => ({ certification }))
      const { id } = movie()
      const details = (await fetchDetails([id]))[id]
      return [details.certification, newGame([movie({ details })]).pool[0].traits['rating:adult']]
    }
    assert.deepEqual(await read('NR', '', 'R'), ['R', 1])
    assert.deepEqual(await read('NR', 'PG'), ['PG', 0])
    // Counting these as unknown (0.5) made the picks worse in simulations
    assert.deepEqual(await read('NR'), ['NR', 0])
    assert.deepEqual(await read(''), ['', 0.5])
  })

  const fine = ['PG', 'PG-13', 'G', 'NR', '']
  // Three of each, so the "never leave fewer than 5 movies" rule can't hide a mistake
  const pool = ['R', 'NC-17', ...fine].flatMap((rating) => [rated(rating), rated(rating), rated(rating)])

  test('a plain No to "rated R?" removes R movies, any other answer keeps them', () => {
    assert.deepEqual([...new Set(ratings(play(pool, [['grown-up', NO]])))], fine)
    for (const value of [YES, PROBABLY, DONT_KNOW, PROBABLY_NOT]) {
      assert.equal(ratings(play(pool, [['grown-up', value]])).length, pool.length)
    }
  })

  test('an R rating that loads after the No still counts', () => {
    const late = movie()
    const game = play([...pool, late], [['grown-up', NO]])
    assert.ok(candidates(game).some((m) => m.id === late.id))
    const loaded = attachDetails(game, { [late.id]: rated('R').details })
    assert.ok(!candidates(loaded).some((m) => m.id === late.id))
  })
})

describe('length', () => {
  const lasting = (runtime) => movie({ details: { runtime, certification: '', keywordIds: [], inCollection: false, budget: 0 } })
  // 0 = TMDB doesn't know how long it is
  const pool = [90, 119, 120, 150, 0].flatMap((runtime) => [lasting(runtime), lasting(runtime), lasting(runtime)])
  const lengths = (game) => [...new Set(candidates(game).map((m) => m.details.runtime))]

  test('a plain Yes to "under 2 hours?" removes longer movies, any other answer keeps them', () => {
    assert.deepEqual(lengths(play(pool, [['under-2h', YES]])), [90, 119, 0])
    for (const value of [PROBABLY, DONT_KNOW, PROBABLY_NOT, NO]) {
      assert.equal(candidates(play(pool, [['under-2h', value]])).length, pool.length)
    }
  })

  test('a No to "under 2 hours?" doesn\'t favor long movies: it often means "I don\'t mind"', () => {
    for (const value of [NO, PROBABLY_NOT]) {
      const game = play(pool, [['under-2h', value]])
      assert.deepEqual([...new Set(game.pool.map((m) => scoreMovie(game, m)))], [0])
    }
  })

  test('the other length questions only follow an answer they fit', () => {
    const next = (...answers) => {
      const game = { ...play(pool, answers), detailsLoaded: true }
      return nextQuestion(game, ['under-2h', 'short', 'long'].map(question))?.question.id
    }
    assert.equal(next(['under-2h', YES]), 'short')
    assert.equal(next(['under-2h', NO]), 'long')
    assert.equal(next(['under-2h', DONT_KNOW]), undefined)
  })
})

// Runs a copy of the real server in a temporary folder, so your own
// profiles, settings and built app are never touched
describe('server', () => {
  const project = path.join(import.meta.dirname, '..')
  let folder, profilesFile, server, address, seerr
  let seerrRequests = 0

  async function listen(httpServer) {
    httpServer.listen(0, '127.0.0.1')
    await once(httpServer, 'listening')
    return httpServer.address().port
  }

  before(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'reelmind-test-'))
    profilesFile = path.join(folder, 'profiles.json')
    await cp(path.join(project, 'server'), path.join(folder, 'server'), { recursive: true })
    await cp(path.join(project, 'package.json'), path.join(folder, 'package.json'))
    await mkdir(path.join(folder, 'dist'))
    await writeFile(path.join(folder, 'dist', 'index.html'), 'the app')

    seerr = http.createServer((req, res) => {
      seerrRequests++
      res.writeHead(201, { 'content-type': 'application/json' }).end('{"status":2}')
    })
    const seerrPort = await listen(seerr)
    const spare = http.createServer()
    const port = await listen(spare)
    await new Promise((done) => spare.close(done))

    address = `http://127.0.0.1:${port}`
    server = spawn(process.execPath, ['server/index.js'], {
      cwd: folder,
      env: {
        ...process.env,
        PORT: port,
        PROFILES_FILE: profilesFile,
        TMDB_TOKEN: '',
        SEERR_URL: `http://127.0.0.1:${seerrPort}`,
        SEERR_API_KEY: 'test',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(() => assert.fail("the server didn't start")),
    ])
  })

  after(async () => {
    if (server?.exitCode === null) {
      server.kill()
      await once(server, 'exit')
    }
    seerr?.close()
    if (folder) await rm(folder, { recursive: true, force: true })
  })

  const status = async (url, options) => (await fetch(address + url, options)).status
  const post = (url, body, type = 'application/json') =>
    status(url, { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(body) })

  test("a broken address gets an error and doesn't stop the server", async () => {
    assert.equal(await status('//'), 400)
    assert.equal(await status('/'), 200)
  })

  test("other websites can't request movies or add profiles as you", async () => {
    assert.equal(await post('/api/seerr/request', { tmdbId: 603 }, 'text/plain'), 415)
    assert.equal(await post('/api/profiles', { name: 'Stranger' }, 'text/plain'), 415)
    assert.equal(seerrRequests, 0)
    assert.equal(await post('/api/seerr/request', { tmdbId: 603 }), 200)
    assert.equal(seerrRequests, 1)
  })

  test('any profile that can be added can also be opened and deleted', async () => {
    assert.equal(await post('/api/profiles', { name: '.' }), 400)
    assert.equal(await post('/api/profiles', { name: '..' }), 400)
    for (const name of ['...', 'a/b', '50% off?', '#1 fan', 'Zoë 🍿']) {
      assert.equal(await post('/api/profiles', { name }), 201, name)
      const url = `/api/profiles/${encodeURIComponent(name)}`
      assert.equal(await status(url), 200, name)
      assert.equal(await status(url, { method: 'DELETE' }), 200, name)
    }
  })

  test('a mistake in profiles.json is reported, never saved over', async () => {
    const good = { name: 'Ana', seen: [{ id: 603, title: 'The Matrix' }] }
    for (const broken of [{ name: 'Ben', seen: [{ id: '603' }] }, { name: 'Ben', seen: 'none' }, { seen: [] }]) {
      const text = JSON.stringify({ profiles: [good, broken] })
      await writeFile(profilesFile, text)
      assert.equal(await post('/api/profiles', { name: 'Cleo' }), 500)
      assert.equal(await readFile(profilesFile, 'utf8'), text)
    }
    await rm(profilesFile)
  })

  test('the server survives the moment a new build replaces the app', async () => {
    const page = path.join(folder, 'dist', 'index.html')
    await rename(page, `${page}.away`)
    assert.equal(await status('/'), 503)
    await rename(`${page}.away`, page)
    assert.equal(await status('/'), 200)
  })
})
