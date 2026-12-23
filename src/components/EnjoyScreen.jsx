import { useEffect, useState } from 'react'
import { fetchTrailerUrl, posterUrl } from '../api/tmdb.js'
import SeerrPanel from './SeerrPanel.jsx'

// After you accept a pick: its poster, a trailer link if there is one, and
// whether it's on your server (Seerr). Back returns to the result.
export default function EnjoyScreen({ movie, onRequested, onRestart, onBack }) {
  const [trailer, setTrailer] = useState(null)
  const poster = posterUrl(movie.poster_path, 'w342')

  useEffect(() => {
    let current = true
    fetchTrailerUrl(movie)
      .then((url) => current && setTrailer(url))
      .catch(() => {}) // not critical: the screen just has no trailer link
    return () => {
      current = false
    }
  }, [movie])

  return (
    <section className="result">
      <p className="enjoy">Enjoy {movie.title}! 🍿</p>
      {poster && <img className="poster" src={poster} alt={`Poster for ${movie.title}`} />}
      {trailer && (
        <a className="answer-button wide-button" href={trailer} target="_blank" rel="noreferrer">
          ▶ Watch trailer
        </a>
      )}
      <SeerrPanel movie={movie} onRequested={onRequested} />
      <button type="button" className="answer-button wide-button" onClick={onRestart}>
        Play again
      </button>
      <button type="button" className="text-button" onClick={onBack}>
        ← Back
      </button>
    </section>
  )
}
