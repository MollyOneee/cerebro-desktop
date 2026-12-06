# Cerebro

**A calm desktop workspace for talking to AI, across models and providers.**

Cerebro is a native desktop client built with Tauri, React, and OpenCode. It combines streaming AI chat, image input, and a low-latency voice conversation powered by Gemini Live in one focused interface.

![Cerebro desktop app](assets/cerebro-app.png)

> Cerebro is an early prototype. Chat and voice are usable today; dedicated Study and Code workflows are next.

## What works

- Streamed chat with models exposed by your OpenCode providers
- Provider setup and model switching inside the app
- Markdown, tables, code, math, and image attachments
- Realtime voice conversation with interruption support
- Finalized user and assistant transcripts after each voice turn
- Local session history and a resizable desktop interface

## Voice architecture

The renderer never connects to Gemini Live with a long-lived API key.

1. The user enters a Gemini API key in Cerebro.
2. Tauri exchanges it for a one-use ephemeral token.
3. The key remains only in the running app's memory.
4. The WebView sends 16 kHz PCM microphone audio over WebSocket.
5. Gemini Live returns 24 kHz PCM audio plus input and output transcripts.

This keeps the realtime path direct while avoiding credentials in source code, local storage, or the WebSocket URL.

## Why Cerebro

Most AI desktop clients stop at a text box. Cerebro is moving toward a workspace where a voice tutor can stay in conversation, understand what is on screen, and delegate longer work to background coding agents without interrupting the user.

The current release establishes that foundation:

- OpenCode provides the local agent and model-provider layer.
- Gemini Live provides natural, interruptible voice.
- Tauri keeps the app native and the local engine isolated behind an authenticated loopback connection.

## Grok path

The chat layer is provider-independent and can use Grok through OpenCode's xAI provider. The current voice prototype uses Gemini Live because it is available on a free API tier; the next backend target is Grok Voice, keeping the same native audio and transcript experience while adding Grok-native tool calls and background delegation.

## Run locally

### Requirements

- Node.js 20+
- Rust stable
- [OpenCode](https://opencode.ai/) installed and available on `PATH`
- A Gemini API key for voice, created in [Google AI Studio](https://aistudio.google.com/app/apikey)

### Development

```bash
npm install
npm run tauri dev
```

If OpenCode is installed outside `PATH`, point Cerebro to it:

```bash
CEREBRO_ENGINE=/absolute/path/to/opencode npm run tauri dev
```

On Windows PowerShell:

```powershell
$env:CEREBRO_ENGINE = "C:\path\to\opencode.exe"
npm run tauri dev
```

### Checks

```bash
npm run build
cd src-tauri
cargo check
```

## Roadmap

- Study mode with screen context and a persistent voice tutor
- Background delegation from voice into OpenCode tasks
- Code mode coordinated by a lead agent and specialist sub-agents
- Packaged releases for Windows and macOS

## Stack

- [Tauri 2](https://tauri.app/)
- [React](https://react.dev/) + TypeScript
- [OpenCode](https://opencode.ai/)
- [Gemini Live API](https://ai.google.dev/gemini-api/docs/live-api)
