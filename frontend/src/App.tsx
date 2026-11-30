import { useEffect, useRef, useState } from 'react'
import './App.css'
import {
  ApiClientError,
  fetchHealth,
  KEY_NOT_SET_MESSAGE,
  processDevTranscript,
  processVoiceAudio,
  requestReadback,
  READBACK_ERROR,
  STEP_MESSAGES,
} from './api/voiceMessageApi'
import {
  CheckIcon,
  CloseIcon,
  MicIcon,
  PlayIcon,
  ReadAgainIcon,
  ReplayIcon,
  RetryIcon,
  StopIcon,
  WarningIcon,
} from './components/ControlIcons'
import type { VoiceMessageResult } from './types/voiceMessage'
import { convertBlobTo16kMonoWav } from './utils/audioEncoder'

type RecorderPhase = 'idle' | 'recording' | 'working'

/** 60s PROCESSING budget after Confirm; NOT a speaking limit. */
const PROCESSING_TIMEOUT_MS = 60_000
const PROCESSING_TIMEOUT_MESSAGE = 'This is taking too long. Please try again.'

const PREFERRED_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']
const MIC_DENIED_MESSAGE = 'Microphone permission was denied. Please allow access and try again.'

function getSupportedMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  return PREFERRED_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
}

function getMicPermissionMessage(err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') return MIC_DENIED_MESSAGE
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') return 'No microphone was found on this device.'
  }
  return 'Could not start the microphone. Please try again.'
}

function AnimatedDots() {
  return (
    <span className="animated-dots" aria-hidden="true">
      <span /><span /><span />
    </span>
  )
}

function Waveform() {
  return (
    <span className="waveform" aria-hidden="true">
      <span /><span /><span /><span /><span />
    </span>
  )
}

export default function App() {
  const [phase, setPhase] = useState<RecorderPhase>('idle')
  const [seconds, setSeconds] = useState(0)
  const [keyNotSet, setKeyNotSet] = useState(false)
  const [devToolsEnabled, setDevToolsEnabled] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(false)

  // Feature 2 outputs
  const [transcript, setTranscript] = useState('')
  const [message, setMessage] = useState('')

  // Dev tools
  const [devTranscript, setDevTranscript] = useState('')
  const [devWorking, setDevWorking] = useState(false)
  const [devError, setDevError] = useState<string | null>(null)
  const [devSkipAudio, setDevSkipAudio] = useState(true)

  // Feature 3: Telugu read-back
  const [readbackTelugu, setReadbackTelugu] = useState('')
  const [readbackWorking, setReadbackWorking] = useState(false)
  const [readbackError, setReadbackError] = useState<string | null>(null)
  const [readbackPlaying, setReadbackPlaying] = useState(false)
  const [readbackSeconds, setReadbackSeconds] = useState(0)
  const [readbackDuration, setReadbackDuration] = useState(0)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [readbackOutdated, setReadbackOutdated] = useState(false)
  const [readbackHasAudio, setReadbackHasAudio] = useState(false)


  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const timerRef = useRef<number | null>(null)
  const doneTimeoutRef = useRef<number | null>(null)
  const discardOnStopRef = useRef(false)
  const stopResolverRef = useRef<((blob: Blob) => void) | null>(null)
  const recordedBlobRef = useRef<Blob | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)
  const audioBlobRef = useRef<Blob | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const readbackTimerRef = useRef<number | null>(null)

  useEffect(() => {
    fetchHealth()
      .then((health) => {
        setKeyNotSet(!health.keyConfigured)
        setDevToolsEnabled(health.devToolsEnabled === true)
      })
      .catch(() => { /* can't reach server */ })
  }, [])

  const clearTimer = () => { if (timerRef.current !== null) { window.clearInterval(timerRef.current); timerRef.current = null } }
  const clearDoneTimer = () => { if (doneTimeoutRef.current !== null) { window.clearTimeout(doneTimeoutRef.current); doneTimeoutRef.current = null } }
  const stopMediaTracks = () => { if (streamRef.current) { for (const t of streamRef.current.getTracks()) t.stop(); streamRef.current = null } }

  const cleanupRecording = () => {
    clearTimer()
    const recorder = mediaRecorderRef.current
    if (recorder && recorder.state !== 'inactive') { discardOnStopRef.current = true; recorder.stop() }
    mediaRecorderRef.current = null
    stopMediaTracks()
    chunksRef.current = []
    stopResolverRef.current = null
    recordedBlobRef.current = null
  }

  const clearReadbackTimer = () => { if (readbackTimerRef.current !== null) { window.clearInterval(readbackTimerRef.current); readbackTimerRef.current = null } }
  const revokeReadbackAudio = () => { if (audioUrlRef.current) { URL.revokeObjectURL(audioUrlRef.current); audioUrlRef.current = null } }

  const stopReadbackAudio = () => {
    const a = audioRef.current
    if (a) { a.pause(); try { a.currentTime = 0 } catch { /* noop */ } }
    clearReadbackTimer(); setReadbackPlaying(false); setReadbackSeconds(0)
  }

  const unlockAudio = () => {
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (Ctx) { audioCtxRef.current = audioCtxRef.current ?? new Ctx(); void audioCtxRef.current.resume() }
    } catch { /* noop */ }
  }

  const playReadbackAudio = () => {
    const a = audioRef.current
    if (!a || !a.src) return
    setAutoplayBlocked(false); a.currentTime = 0
    void a.play().then(() => setReadbackPlaying(true)).catch(() => { setAutoplayBlocked(true); setReadbackPlaying(false) })
  }

  const replayReadbackAudio = () => {
    const a = audioRef.current
    // NO network request; replay audio already in browser memory; never replay out-of-date audio
    if (!a || !a.src || readbackOutdated || !readbackHasAudio || readbackWorking) return
    setAutoplayBlocked(false)
    a.currentTime = 0
    void a.play().then(() => setReadbackPlaying(true)).catch(() => setAutoplayBlocked(true))
  }

  const startReadback = async (english: string, skipAudio = false) => {
    const text = english.trim()
    stopReadbackAudio(); revokeReadbackAudio()
    setReadbackError(null); setReadbackTelugu(''); setReadbackDuration(0); setAutoplayBlocked(false); setReadbackOutdated(false); setReadbackHasAudio(false)
    if (!text) return
    setReadbackWorking(true)
    try {
      const res = await requestReadback(text, skipAudio)
      setReadbackTelugu(res.telugu)
      let duration = 0
      if (res.audio) {
        const blob = new Blob([Uint8Array.from(atob(res.audio), (c) => c.charCodeAt(0))], { type: res.mimeType || 'audio/wav' })
        audioBlobRef.current = blob
        revokeReadbackAudio()
        const url = URL.createObjectURL(blob)
        audioUrlRef.current = url
        setReadbackHasAudio(true)
        const a = audioRef.current
        if (a) {
          a.src = url
          await new Promise<void>((resolve) => {
            const onMeta = () => { duration = a.duration || 0; a.removeEventListener('loadedmetadata', onMeta); resolve() }
            a.addEventListener('loadedmetadata', onMeta)
            window.setTimeout(() => { a.removeEventListener('loadedmetadata', onMeta); resolve() }, 1000)
          })
          setReadbackDuration(duration)
          console.log({ telugu: res.telugu, duration }) // never audio data
          try { await a.play(); setReadbackPlaying(true); setAutoplayBlocked(false) }
          catch { setAutoplayBlocked(true); setReadbackPlaying(false) }
        }
      } else { console.log({ telugu: res.telugu, duration: 0 }) }
    } catch (err) {
      setReadbackError(err instanceof ApiClientError ? err.friendlyMessage : READBACK_ERROR)
    } finally { setReadbackWorking(false) }
  }

  const startRecording = async () => {
    clearDoneTimer(); setShowDone(false); setErrorMessage(null)
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErrorMessage('Audio recording is not supported in this browser.'); return
    }
    let stream: MediaStream
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }) }
    catch (err) { setErrorMessage(getMicPermissionMessage(err)); return }

    const mimeType = getSupportedMimeType()
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
    streamRef.current = stream; mediaRecorderRef.current = recorder; chunksRef.current = []; discardOnStopRef.current = false; stopResolverRef.current = null

    recorder.ondataavailable = (event: BlobEvent) => { if (event.data.size > 0) chunksRef.current.push(event.data) }
    recorder.onstop = () => {
      clearTimer(); stopMediaTracks()
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
      chunksRef.current = []
      if (discardOnStopRef.current) { discardOnStopRef.current = false; stopResolverRef.current = null; return }
      recordedBlobRef.current = blob
      if (stopResolverRef.current) { const resolve = stopResolverRef.current; stopResolverRef.current = null; resolve(blob) }
    }

    recorder.start(250)
    const startedAt = Date.now(); setSeconds(0); setPhase('recording')
    timerRef.current = window.setInterval(() => { setSeconds(Math.floor((Date.now() - startedAt) / 1000)) }, 250)
  }

  const stopRecorderAndGetBlob = (): Promise<Blob> => {
    if (recordedBlobRef.current) return Promise.resolve(recordedBlobRef.current)
    const recorder = mediaRecorderRef.current
    if (!recorder || recorder.state === 'inactive') return Promise.reject(new Error('NO_RECORDING'))
    return new Promise<Blob>((resolve) => { stopResolverRef.current = resolve; discardOnStopRef.current = false; recorder.stop() })
  }

  const handleConfirm = async () => {
    if (phase !== 'recording') return
    setErrorMessage(null); clearDoneTimer(); setShowDone(false); clearTimer(); unlockAudio()
    let rawBlob: Blob
    try { rawBlob = await stopRecorderAndGetBlob() }
    catch { setPhase('idle'); setSeconds(0); setErrorMessage(STEP_MESSAGES.hearing); return }

    setPhase('working'); mediaRecorderRef.current = null; recordedBlobRef.current = null

    const controller = new AbortController()
    const processingTimer = window.setTimeout(() => controller.abort(), PROCESSING_TIMEOUT_MS)
    try {
      const work = (async () => {
        const wavBlob = await convertBlobTo16kMonoWav(rawBlob)
        return processVoiceAudio(wavBlob, controller.signal)
      })()
      const result = await Promise.race<VoiceMessageResult>([
        work,
        new Promise((_resolve, reject) => {
          controller.signal.addEventListener('abort', () => reject(new ApiClientError(PROCESSING_TIMEOUT_MESSAGE)), { once: true })
        }),
      ])
      await applyResult(result)
      setPhase('idle'); setSeconds(0); setShowDone(true)
      doneTimeoutRef.current = window.setTimeout(() => setShowDone(false), 4000)
    } catch (err) {
      setPhase('idle'); setSeconds(0)
      if (err instanceof ApiClientError) setErrorMessage(err.friendlyMessage)
      else if (err instanceof Error && err.message === 'AUDIO_TOO_SHORT') setErrorMessage(STEP_MESSAGES.hearing)
      else setErrorMessage(STEP_MESSAGES.hearing)
    } finally { window.clearTimeout(processingTimer); controller.abort() }
  }

  const handleCancel = () => {
    if (phase !== 'recording') return
    cleanupRecording(); setPhase('idle'); setSeconds(0); setErrorMessage(null); resetOutputs()
  }

  const handleRetry = () => {
    if (phase !== 'recording') return
    cleanupRecording(); setPhase('idle'); setSeconds(0); setErrorMessage(null); resetOutputs(); void startRecording()
  }

  const resetOutputs = () => {
    setTranscript(''); setMessage(''); setShowDone(false)
    stopReadbackAudio(); revokeReadbackAudio(); audioBlobRef.current = null
    setReadbackTelugu(''); setReadbackError(null); setReadbackDuration(0); setAutoplayBlocked(false); setReadbackOutdated(false); setReadbackHasAudio(false)

  }

  const applyResult = async (result: VoiceMessageResult, skipAudio = false) => {
    const { payload } = result
    console.log(payload) // full payload to browser DevTools
    setTranscript(payload.transcript)
    const msg = result.message ?? ''
    setMessage(msg)
    // read-back (feature 3)
    if (msg) await startReadback(msg, skipAudio)
  }

  const handleDevRun = async () => {
    const text = devTranscript.trim()
    if (!text) { setDevError('Paste a Telugu transcript first.'); return }
    setDevError(null); setDevWorking(true); setErrorMessage(null)
    try { const result = await processDevTranscript(text); await applyResult(result, devSkipAudio) }
    catch (err) { setDevError(err instanceof ApiClientError ? err.friendlyMessage : 'Could not process. Please try again.') }
    finally { setDevWorking(false) }
  }

  useEffect(() => {
    return () => {
      clearDoneTimer(); cleanupRecording(); clearReadbackTimer(); revokeReadbackAudio()
      audioCtxRef.current?.close().catch(() => undefined)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // seconds while read-back plays
  useEffect(() => {
    if (readbackPlaying) {
      readbackTimerRef.current = window.setInterval(() => { const a = audioRef.current; setReadbackSeconds(a ? Math.floor(a.currentTime) : 0) }, 250)
    } else { clearReadbackTimer() }
    return () => clearReadbackTimer()
  }, [readbackPlaying])

  const isWorking = phase === 'working'
  const isRecording = phase === 'recording'
  const micDisabled = phase !== 'idle'
  const actionButtonsDisabled = !isRecording || isWorking
  const readbackBusy = readbackWorking

  return (
    <div className="site">
      <header className="site-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">●</span>
          <span className="brand-name">Voice-to-Message</span>
        </div>
        <h1 className="app-title">Voice-to-Message</h1>
      </header>

      <section className="hero" aria-label="Intro">
        <p className="hero-line">Speak in Telugu. We'll write it in English, and read it back so you can trust it.</p>
      </section>

      {keyNotSet && (
        <div className="banner banner-warning" role="status">
          <span className="banner-icon"><WarningIcon /></span>
          <span>{KEY_NOT_SET_MESSAGE}</span>
        </div>
      )}

      <div className="visually-hidden" aria-live="polite" role="status">
        {isRecording ? 'Listening' : ''}{isWorking ? 'Working' : ''}{readbackWorking ? 'Working' : ''}
      </div>

      {(errorMessage || (phase === 'idle' && showDone && !isWorking)) && (
        <div className="status-stack">
          {errorMessage && (
            <div className="banner banner-error" role="alert"><span className="banner-icon"><WarningIcon /></span><span>{errorMessage}</span></div>
          )}
          {!errorMessage && phase === 'idle' && showDone && !isWorking && (
            <div className="banner banner-done" role="status"><span className="banner-icon"><CheckIcon /></span><span>Done</span></div>
          )}
        </div>
      )}

      <div className="workspace">
        {/* LEFT: Record */}
        <section className="card record-panel" aria-label="Record">
          <h2 className="section-title">Record</h2>
          <div className="status-region" aria-live="polite">
            {isRecording && (
              <div className="status-pill status-recording"><span className="record-indicator" aria-hidden="true" /><span>Listening</span><Waveform /><span className="seconds-counter">{seconds}s</span></div>
            )}
            {isWorking && (<div className="status-pill status-working"><span>Working</span><AnimatedDots /></div>)}
          </div>

          <div className="controls-panel" aria-label="Voice recording controls">
            <div className="mic-wrap">
              {isRecording && <span className="mic-ring" aria-hidden="true" />}
              <button type="button" className="icon-btn icon-btn-mic" aria-label="Start recording" title="Start recording" onClick={() => void startRecording()} disabled={micDisabled}>
                <MicIcon />
              </button>
            </div>
            {isRecording && <Waveform />}

            <div className="secondary-controls">
              <button type="button" className="icon-btn icon-btn-secondary icon-btn-confirm" aria-label="Confirm and process recording" title="Stop and confirm" onClick={() => void handleConfirm()} disabled={actionButtonsDisabled}><CheckIcon /></button>
              <button type="button" className="icon-btn icon-btn-secondary icon-btn-cancel" aria-label="Cancel recording" title="Cancel" onClick={handleCancel} disabled={actionButtonsDisabled}><CloseIcon /></button>
              <button type="button" className="icon-btn icon-btn-secondary icon-btn-retry" aria-label="Retry recording" title="Retry" onClick={handleRetry} disabled={actionButtonsDisabled}><RetryIcon /></button>
            </div>
          </div>
        </section>

        {/* RIGHT: results */}
        <div className="results">
          <section className="card" aria-label="What we heard">
            <h2 className="section-title">What we heard</h2>
            <span className="section-sub" lang="te">Telugu transcript</span>
            {transcript.length > 0 ? <p className="transcript-text" lang="te">{transcript}</p> : <p className="muted">Your Telugu transcript will appear here.</p>}
          </section>


          <section className="card" aria-label="English message">
            <label className="section-title message-label" htmlFor="message-box">English message</label>
            <textarea id="message-box" className="message-textarea" value={message} onChange={(e) => { setMessage(e.target.value); if (readbackHasAudio || readbackTelugu.length > 0) setReadbackOutdated(true) }} placeholder="Your English message will appear here..." rows={5} />
            <p className="message-note">Check before using.</p>
          </section>
      <section className="card readback-card" aria-label="Telugu read-back">
            <h2 className="section-title">Telugu read-back</h2>
            <div className="readback-controls">
              {readbackPlaying ? (
                <button type="button" className="icon-btn icon-btn-secondary readback-stop" aria-label="Stop read-back" title="Stop" onClick={stopReadbackAudio}><StopIcon /></button>
              ) : (
                <button type="button" className="icon-btn readback-listen" aria-label="Listen again" title="Listen again — replay, no new API call" onClick={replayReadbackAudio} disabled={readbackBusy || readbackTelugu.length === 0}><ReplayIcon /></button>
              )}
              {autoplayBlocked && !readbackPlaying && (
                <button type="button" className="icon-btn icon-btn-mic readback-play-big" aria-label="Play read-back" title="Play" onClick={playReadbackAudio}><PlayIcon /></button>
              )}
              <button type="button" className="icon-btn icon-btn-secondary readback-again" aria-label="Regenerate read-back" title="Regenerate read-back from edited English" onClick={() => void startReadback(message)} disabled={!message || readbackBusy}><ReadAgainIcon /></button>
            </div>

            {readbackBusy && (<div className="status-pill status-working"><span>Working</span><AnimatedDots /></div>)}
            {readbackPlaying && (<span className="readback-seconds seconds-counter" aria-live="off">{readbackSeconds}s{readbackDuration > 0 ? ` / ${Math.round(readbackDuration)}s` : ''}</span>)}
            {readbackPlaying && <Waveform />}

            {readbackTelugu.length > 0 ? (
              <div className="readback-text"><span className="readback-label" lang="te">Telugu read-back</span><span className="readback-telugu-text" lang="te">{readbackTelugu}</span></div>
            ) : (<p className="muted">A spoken Telugu read-back will appear here.</p>)}

            {readbackError && (<div className="banner banner-error readback-error" role="alert"><span className="banner-icon"><WarningIcon /></span><span>{readbackError}</span></div>)}
            {autoplayBlocked && !readbackPlaying && <p className="hint">Audio couldn't start automatically. Tap Play. (Text still shown.)</p>}
            {readbackOutdated && readbackHasAudio && <p className="hint" role="status">Read-back is out of date. Regenerate it.</p>}

            <audio ref={audioRef} hidden onEnded={() => { setReadbackPlaying(false); setReadbackSeconds(0) }} onPause={() => setReadbackPlaying(false)} onPlay={() => setReadbackPlaying(true)} />
          </section>
        </div>
      </div>

      {devToolsEnabled && (
        <details className="card dev-tools">
          <summary className="dev-tools-summary">Developer</summary>
          <div className="dev-tools-body">
            <label className="message-label" htmlFor="dev-transcript">Paste a Telugu transcript (no recording)</label>
            <textarea id="dev-transcript" className="message-textarea" value={devTranscript} onChange={(e) => setDevTranscript(e.target.value)} placeholder="రేపు సాయంత్రం 5 గంటలకు shop open ఉంటుంది" lang="te" rows={3} />
            <label className="dev-skip"><input type="checkbox" checked={devSkipAudio} onChange={(e) => setDevSkipAudio(e.target.checked)} /><span>Skip audio (no speech credits)</span></label>
            <button type="button" className="dev-run-btn" onClick={() => void handleDevRun()} disabled={devWorking}>{devWorking ? 'Working…' : 'Run steps 1-2'}</button>
            {devError && <p className="dev-error" role="alert">{devError}</p>}
          </div>
        </details>
      )}
    </div>
  )
}
