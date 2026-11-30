const TARGET_SAMPLE_RATE = 16000
const MIN_DURATION_SECONDS = 0.2

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i))
  }
}

function encodeLinear16Wav(samples: Float32Array, sampleRate: number): Blob {
  const dataByteLength = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataByteLength)
  const view = new DataView(buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataByteLength, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // Byte rate
  view.setUint16(32, 2, true) // Block align
  view.setUint16(34, 16, true) // Bits per sample
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataByteLength, true)

  let byteOffset = 44
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff
    view.setInt16(byteOffset, Math.round(int16), true)
    byteOffset += 2
  }

  return new Blob([buffer], { type: 'audio/wav' })
}

/**
 * Decodes browser-recorded audio and resamples to 16kHz mono 16-bit PCM WAV.
 */
export async function convertBlobTo16kMonoWav(blob: Blob): Promise<Blob> {
  if (blob.size === 0) {
    throw new Error('EMPTY_AUDIO')
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext

  if (!AudioCtx || typeof OfflineAudioContext === 'undefined') {
    throw new Error('AUDIO_UNSUPPORTED')
  }

  const rawBytes = await blob.arrayBuffer()
  const decodeCtx = new AudioCtx()

  let decoded: AudioBuffer
  try {
    decoded = await decodeCtx.decodeAudioData(rawBytes)
  } finally {
    await decodeCtx.close().catch(() => undefined)
  }

  if (decoded.duration < MIN_DURATION_SECONDS) {
    throw new Error('AUDIO_TOO_SHORT')
  }

  const frameCount = Math.max(
    1,
    Math.ceil(decoded.duration * TARGET_SAMPLE_RATE),
  )
  const offlineCtx = new OfflineAudioContext(1, frameCount, TARGET_SAMPLE_RATE)
  const source = offlineCtx.createBufferSource()
  source.buffer = decoded
  source.connect(offlineCtx.destination)
  source.start(0)

  const rendered = await offlineCtx.startRendering()
  const channelData = rendered.getChannelData(0)
  return encodeLinear16Wav(channelData, TARGET_SAMPLE_RATE)
}
