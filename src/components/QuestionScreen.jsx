import { useEffect } from 'react'
import Bubble from './Bubble.jsx'

// Button order on screen (also keys 1-5), and the value each answer feeds the algorithm
const ANSWERS = [
  { label: 'Yes', value: 1 },
  { label: 'No', value: -1 },
  { label: "Don't know", value: 0 },
  { label: 'Probably', value: 0.5 },
  { label: 'Probably not', value: -0.5 },
]

export default function QuestionScreen({
  number,
  max,
  text,
  busy,
  showing,
  onAnswer,
  canStop,
  onStop,
  canGoBack,
  onBack,
}) {
  useEffect(() => {
    function onKeyDown(event) {
      const answer = ANSWERS[event.key - 1]
      const isShortcut = event.ctrlKey || event.altKey || event.metaKey
      const isTyping = event.target.matches('input')
      // repeat: holding a key down answers one question, not all of them
      if (!answer || busy || !showing || isShortcut || isTyping || event.repeat) return
      onAnswer(answer.value)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  })

  return (
    <>
      <Bubble label={`Question ${number} of up to ${max}`} thinking={busy}>
        {text}
      </Bubble>

      <div className="answers">
        {ANSWERS.map((answer, i) => (
          <button
            key={answer.label}
            type="button"
            className="answer-button"
            aria-keyshortcuts={i + 1}
            disabled={busy}
            onClick={() => onAnswer(answer.value)}
          >
            <kbd className="key-hint" aria-hidden="true">
              {i + 1}
            </kbd>
            {answer.label}
          </button>
        ))}
      </div>

      {(canGoBack || canStop) && (
        <div className="screen-links">
          {canGoBack && (
            <button type="button" className="text-button" disabled={busy} onClick={onBack}>
              ← Back
            </button>
          )}
          {canStop && (
            <button type="button" className="text-button" disabled={busy} onClick={onStop}>
              Stop and show my pick
            </button>
          )}
        </div>
      )}
    </>
  )
}
