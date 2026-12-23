import { useEffect, useRef, useState } from 'react'

interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  processLocally?: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type Engine = (new () => Recognition) & {
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>
}

export function VoiceInput({ onText }: { onText: (text: string) => void }) {
  const browser = window as Window & { SpeechRecognition?: Engine; webkitSpeechRecognition?: Engine }
  const Engine = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
  const [listening, setListening] = useState(false)
  const [message, setMessage] = useState('')
  const current = useRef<Recognition | null>(null)
  useEffect(() => () => {
    const session = current.current
    current.current = null
    if (session) { session.onend = null; session.onerror = null; session.onresult = null; session.abort() }
  }, [])

  async function start() {
    if (!Engine || current.current) return
    const session = new Engine()
    current.current = session
    setListening(true)
    setMessage('Checking speech recognition…')
    try {
      const local = 'processLocally' in session && !!Engine.available &&
        await Engine.available({ langs: ['en-US'], processLocally: true }).then((value) => value === 'available', () => false)
      if (current.current !== session) return
      if (!local && !window.confirm('This browser may send microphone audio to its speech recognition service. Continue?')) {
        current.current = null
        setListening(false)
        setMessage('Voice input cancelled. You can type your command.')
        return
      }
      if ('processLocally' in session) session.processLocally = local
      session.lang = 'en-US'
      session.continuous = false
      session.interimResults = false
      session.onresult = (event) => {
        if (current.current !== session) return
        const text = event.results[0]?.[0]?.transcript
        if (text) { onText(text); setMessage('Transcription ready to review and edit.') }
      }
      session.onerror = ({ error }) => {
        if (current.current !== session) return
        setMessage(error === 'not-allowed' || error === 'service-not-allowed'
          ? 'Microphone access was denied. You can type your command.' : 'Voice input failed: ' + error + '. You can type your command.')
        current.current = null
        setListening(false)
      }
      session.onend = () => {
        if (current.current !== session) return
        current.current = null
        setListening(false)
        setMessage((old) => old.startsWith('Listening') ? 'Listening ended. You can type your command.' : old)
      }
      session.start()
      setMessage(local ? 'Listening with on-device recognition.' : 'Listening with browser speech recognition.')
    } catch {
      if (current.current !== session) return
      current.current = null
      setListening(false)
      setMessage('Microphone could not start. You can type your command.')
    }
  }

  return <div>
    {Engine ? <div className="simulation-actions">
      <button type="button" disabled={listening} onClick={() => void start()}>Start Listening</button>
      <button type="button" disabled={!listening} onClick={() => {
        const session = current.current
        current.current = null
        session?.abort()
        setListening(false)
        setMessage('Listening stopped.')
      }}>Stop Listening</button>
    </div> : <p className="simulation-note">Speech recognition is unavailable in this browser. Text input is available.</p>}
    {message && <p className="simulation-note" role="status">{message}</p>}
  </div>
}
