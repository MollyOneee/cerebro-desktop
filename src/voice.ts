import { invoke } from "@tauri-apps/api/core"

export type VoiceStatus = "connecting" | "listening" | "speaking"
export type VoiceRole = "user" | "assistant"

type Callbacks = {
  onStatus: (status: VoiceStatus) => void
  onTranscript: (role: VoiceRole, text: string) => void
  onTurnComplete: () => void
  onError: (message: string) => void
  onClose: () => void
}

type ServerMessage = {
  setupComplete?: unknown
  error?: { message?: string }
  serverContent?: {
    inputTranscription?: { text?: string }
    outputTranscription?: { text?: string }
    interrupted?: boolean
    turnComplete?: boolean
    modelTurn?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] }
  }
}

export class VoiceSession {
  private socket?: WebSocket
  private context?: AudioContext
  private stream?: MediaStream
  private processor?: ScriptProcessorNode
  private sources = new Set<AudioBufferSourceNode>()
  private playAt = 0
  private closed = false

  constructor(
    private token: string,
    private callbacks: Callbacks,
  ) {}

  start() {
    this.callbacks.onStatus("connecting")
    return new Promise<void>((resolve, reject) => {
      const url =
        "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1alpha.GenerativeService.BidiGenerateContentConstrained?access_token=" +
        encodeURIComponent(this.token)
      const socket = new WebSocket(url)
      this.socket = socket
      let ready = false
      let timeout = 0

      const fail = (message: string) => {
        window.clearTimeout(timeout)
        if (!ready) reject(new Error(message))
        this.callbacks.onError(message)
        this.stop()
      }
      timeout = window.setTimeout(() => fail("Gemini Live connection timed out"), 15000)

      socket.onopen = () => {
        console.info("Gemini Live socket opened")
        socket.send(
          JSON.stringify({
            setup: {
              model: "models/gemini-3.8-live",
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Aoede" } } },
              },
              systemInstruction: {
                parts: [
                  {
                    text: "You are Cerebro, a concise, friendly voice assistant. Reply in the language the user speaks. Keep spoken answers natural and brief.",
                  },
                ],
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
            },
          }),
        )
      }
      socket.onmessage = async (event) => {
        const payload =
          event.data instanceof Blob
            ? await event.data.text()
            : event.data instanceof ArrayBuffer
              ? new TextDecoder().decode(event.data)
              : String(event.data)
        const message = JSON.parse(payload) as ServerMessage
        if (message.setupComplete) console.info("Gemini Live setup completed")
        if (message.error?.message) {
          fail(message.error.message)
          return
        }
        if (message.setupComplete && !ready) {
          this.startMicrophone()
            .then(() => {
              window.clearTimeout(timeout)
              ready = true
              this.callbacks.onStatus("listening")
              resolve()
            })
            .catch((error) => fail(error instanceof Error ? error.message : String(error)))
          return
        }
        const content = message.serverContent
        if (!content) return
        if (content.interrupted) this.stopPlayback()
        const input = content.inputTranscription?.text
        const output = content.outputTranscription?.text
        if (input) this.callbacks.onTranscript("user", input)
        if (output) this.callbacks.onTranscript("assistant", output)
        content.modelTurn?.parts?.forEach((part) => {
          const audio = part.inlineData
          if (!audio?.data || !audio.mimeType?.startsWith("audio/")) return
          this.callbacks.onStatus("speaking")
          this.play(audio.data)
        })
        if (content.turnComplete) {
          this.callbacks.onTurnComplete()
          this.callbacks.onStatus("listening")
        }
      }
      socket.onerror = () => fail("Gemini Live connection failed")
      socket.onclose = () => {
        window.clearTimeout(timeout)
        if (!ready && !this.closed) reject(new Error("Gemini Live closed before connecting"))
        this.cleanup()
        this.callbacks.onClose()
      }
    })
  }

  stop() {
    if (this.closed) return
    this.closed = true
    this.socket?.close()
    this.cleanup()
  }

  private async startMicrophone() {
    console.info("Requesting microphone access")
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    })
    if (this.closed) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }
    this.stream = stream
    console.info("Microphone access granted")
    const context = new AudioContext()
    await context.resume()
    this.context = context
    const source = context.createMediaStreamSource(stream)
    const processor = context.createScriptProcessor(4096, 1, 1)
    const silence = context.createGain()
    silence.gain.value = 0
    processor.onaudioprocess = (event) => {
      if (this.socket?.readyState !== WebSocket.OPEN) return
      const pcm = encodePcm16(downsample(event.inputBuffer.getChannelData(0), context.sampleRate, 16000))
      this.socket.send(
        JSON.stringify({
          realtimeInput: { audio: { data: bytesToBase64(pcm), mimeType: "audio/pcm;rate=16000" } },
        }),
      )
    }
    source.connect(processor)
    processor.connect(silence)
    silence.connect(context.destination)
    this.processor = processor
  }

  private play(encoded: string) {
    if (!this.context) return
    const bytes = base64ToBytes(encoded)
    const samples = new Float32Array(bytes.length / 2)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let i = 0; i < samples.length; i += 1) samples[i] = view.getInt16(i * 2, true) / 32768
    const buffer = this.context.createBuffer(1, samples.length, 24000)
    buffer.copyToChannel(samples, 0)
    const source = this.context.createBufferSource()
    source.buffer = buffer
    source.connect(this.context.destination)
    const start = Math.max(this.context.currentTime + 0.03, this.playAt)
    source.start(start)
    this.playAt = start + buffer.duration
    this.sources.add(source)
    source.onended = () => this.sources.delete(source)
  }

  private stopPlayback() {
    this.sources.forEach((source) => source.stop())
    this.sources.clear()
    this.playAt = this.context?.currentTime ?? 0
  }

  private cleanup() {
    this.processor?.disconnect()
    this.processor = undefined
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = undefined
    this.stopPlayback()
    this.context?.close()
    this.context = undefined
  }
}

export async function connectVoice(key: string, callbacks: Callbacks) {
  const token = await invoke<string>("voice_token", { key })
  const session = new VoiceSession(token, callbacks)
  await session.start()
  return session
}

function downsample(input: Float32Array, inputRate: number, outputRate: number) {
  if (inputRate === outputRate) return input
  const ratio = inputRate / outputRate
  const output = new Float32Array(Math.round(input.length / ratio))
  for (let i = 0; i < output.length; i += 1) {
    const start = Math.round(i * ratio)
    const end = Math.min(input.length, Math.round((i + 1) * ratio))
    let total = 0
    for (let j = start; j < end; j += 1) total += input[j]
    output[i] = total / Math.max(1, end - start)
  }
  return output
}

function encodePcm16(input: Float32Array) {
  const bytes = new Uint8Array(input.length * 2)
  const view = new DataView(bytes.buffer)
  input.forEach((sample, index) => view.setInt16(index * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true))
  return bytes
}

function bytesToBase64(bytes: Uint8Array) {
  let binary = ""
  for (let start = 0; start < bytes.length; start += 8192) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 8192))
  }
  return btoa(binary)
}

function base64ToBytes(value: string) {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}
