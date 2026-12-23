import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchTrailerUrl } from '../src/api/tmdb.js'

test('picks a YouTube trailer: English first, then any other, or none', async (t) => {
  let results
  t.mock.method(globalThis, 'fetch', async () => Response.json({ videos: { results } }))
  const video = (key, iso_639_1, fields) => ({ key, iso_639_1, site: 'YouTube', type: 'Trailer', ...fields })
  const trailerFor = (...videos) => {
    results = videos
    return fetchTrailerUrl({ id: 1, original_language: 'ko' })
  }

  const clip = video('clip', 'en', { type: 'Clip' })
  const vimeo = video('vimeo', 'en', { site: 'Vimeo' })
  const korean = video('korean', 'ko')
  assert.equal(await trailerFor(clip, vimeo, korean, video('english', 'en')), 'https://www.youtube.com/watch?v=english')
  assert.equal(await trailerFor(clip, vimeo, korean), 'https://www.youtube.com/watch?v=korean')
  assert.equal(await trailerFor(clip, vimeo), null)
})
