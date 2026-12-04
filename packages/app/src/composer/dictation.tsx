import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { IconButton } from "@opencode/ui/icon-button"
import { Loader } from "@opencode/ui/loader"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import { formatServerError } from "@/runtime/server/errors"
import { transitionDictation, type DictationState } from "./dictation-machine"
import "./dictation.css"

export interface DictationInput {
  permission: () => Promise<boolean>
  transcribe: (audio: Blob, signal: AbortSignal) => Promise<string>
  insert: (text: string) => void
  send: () => boolean
}

export function createDictation(input: DictationInput, language: Pick<ReturnType<typeof useLanguage>, "t">) {
  const [state, setState] = createSignal<DictationState>({ type: "idle" })
  const [started, setStarted] = createSignal(0)

  const dispatch = (event: Parameters<typeof transitionDictation<MediaStream>>[1]) =>
    setState((current) => transitionDictation(current, event))

  function settle(attempt: AbortController, error?: string) {
    if (attempt.signal.aborted) return

    dispatch({ type: "settle", attempt })
    attempt.abort()

    if (error) showToast({ title: error, variant: "error" })
  }

  function cancel() {
    const current = state()

    if (current.type !== "idle") settle(current.attempt)
  }

  onCleanup(cancel)

  function finish(send = false) {
    const current = state()

    if (current.type !== "recording") return

    dispatch({ type: "finish", attempt: current.attempt, send })
    current.stop()
  }

  async function start() {
    if (state().type !== "idle") return
    const attempt = new AbortController()
    dispatch({ type: "start", attempt })
    const signal = attempt.signal

    const timeout = (ms: number, action: () => void) => {
      const timer = window.setTimeout(action, ms)
      signal.addEventListener("abort", () => clearTimeout(timer), { once: true })

      return timer
    }

    const micError = () => settle(attempt, language.t("dictation.microphone"))
    const pending = timeout(60_000, micError)

    try {
      if (!(await input.permission())) return micError()
      signal.throwIfAborted()
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const release = () => stream.getTracks().forEach((track) => track.stop())

      if (signal.aborted) return release()
      signal.addEventListener("abort", release, { once: true })
      clearTimeout(pending)
      const recorder = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 64_000 })
      const chunks: Blob[] = []
      recorder.ondataavailable = (event) => {
        if (!signal.aborted && event.data.size) chunks.push(event.data)
      }

      recorder.onerror = micError
      recorder.onstop = async () => {
        release()

        if (signal.aborted) return
        const current = state()

        if (current.type !== "transcribing") return micError()
        const audio = new Blob(chunks, { type: "application/octet-stream" })

        if (!audio.size) return settle(attempt, language.t("dictation.empty"))

        try {
          const text = await input.transcribe(audio, signal)

          if (signal.aborted) return

          if (!text) return settle(attempt, language.t("dictation.empty"))
          input.insert(text)
          settle(attempt)

          if (current.send && !input.send()) showToast({ title: language.t("dictation.saved") })
        } catch (cause) {
          settle(attempt, formatServerError(cause, language.t, language.t("dictation.failed")))
        }
      }

      recorder.start()
      setStarted(performance.now())
      // Bound the size and duration; a five-minute Opus clip is well below the server's 8 MiB limit.
      const limit = timeout(300_000, finish)
      dispatch({
        type: "ready",
        attempt,
        stream,
        stop: () => {
          clearTimeout(limit)
          timeout(90_000, () => settle(attempt, language.t("dictation.failed")))

          if (recorder.state !== "inactive") recorder.stop()
        },
      })
    } catch {
      micError()
    }
  }

  return { state, started, start, finish, cancel }
}

export function ComposerDictation(props: { input: ReturnType<typeof createDictation>; focusDraft: () => void }) {
  const language = useLanguage()
  const state = props.input.state
  let trigger!: HTMLButtonElement
  let controls!: HTMLDivElement

  function finish(send = false) {
    if (controls.contains(document.activeElement)) trigger.focus({ preventScroll: true })
    props.input.finish(send)
  }

  const label = () => language.t(`dictation.${state().type}`)

  const stream = () => {
    const current = state()

    return current.type === "recording" ? current.stream : undefined
  }

  return (
    <div ref={controls} class="dictation-controls" data-active={state().type !== "idle" ? "" : undefined}>
      <Show when={stream()} keyed>
        {(stream) => <RecordingMeter stream={stream} started={props.input.started()} />}
      </Show>
      <IconButton
        ref={trigger}
        type="button"
        size="large"
        variant="neutral"
        aria-label={state().type === "recording" ? language.t("dictation.keep") : label()}
        title={state().type === "recording" ? language.t("dictation.keep") : label()}
        aria-pressed={state().type === "recording"}
        aria-disabled={state().type === "starting" || state().type === "transcribing"}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (state().type === "recording") return finish()

          if (state().type !== "idle") return
          props.focusDraft()
          void props.input.start()
        }}
        icon={
          <Show
            when={state().type === "starting" || state().type === "transcribing"}
            fallback={<Icon name={state().type === "recording" ? "stop" : "microphone"} />}
          >
            <Loader />
          </Show>
        }
      />
      <Show when={state().type === "recording"}>
        <IconButton
          type="button"
          size="large"
          variant="submit"
          icon={<Icon name="arrow-up" />}
          title={language.t("ui.promptInput.send")}
          aria-label={language.t("ui.promptInput.send")}
          aria-keyshortcuts="Enter"
          onMouseDown={(event: MouseEvent) => event.preventDefault()}
          onClick={() => finish(true)}
        />
      </Show>
      <Show when={state().type !== "idle"}>
        <Show when={state().type !== "recording"}>
          <span role="status" class="dictation-status">
            {label()}
          </span>
        </Show>
        <IconButton
          type="button"
          size="large"
          variant="ghost-muted"
          aria-label={language.t("common.cancel")}
          title={language.t("common.cancel")}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (controls.contains(document.activeElement)) trigger.focus({ preventScroll: true })
            props.input.cancel()
          }}
          icon={<Icon name="close" />}
        />
      </Show>
    </div>
  )
}

function RecordingMeter(props: { stream: MediaStream; started: number }) {
  const language = useLanguage()
  const elapsed = () => Math.floor((performance.now() - props.started) / 1000)
  const [seconds, setSeconds] = createSignal(elapsed())
  let graph!: SVGSVGElement

  onMount(() => {
    const timer = window.setInterval(() => setSeconds(elapsed()), 250)
    onCleanup(() => clearInterval(timer))
    // Only tap the live input; never connect the microphone to the speakers.
    const context = new AudioContext()
    const analyser = context.createAnalyser()
    analyser.fftSize = 1024
    analyser.smoothingTimeConstant = 0.65
    const source = context.createMediaStreamSource(props.stream)
    source.connect(analyser)
    const bins = new Uint8Array(analyser.frequencyBinCount)
    const bars = graph.querySelectorAll("rect")

    const hz = (index: number) =>
      Math.round((100 * 64 ** (index / bars.length) * analyser.fftSize) / context.sampleRate)

    const bands = Array.from(bars, (bar, i) => ({ bar, start: hz(i), end: Math.max(hz(i) + 1, hz(i + 1)) }))

    const draw = window.setInterval(
      () => {
        analyser.getByteFrequencyData(bins)
        bands.forEach(({ bar, start, end }) => {
          let peak = 0

          for (let n = start; n < end; n++) peak = Math.max(peak, bins[n] ?? 0)
          const height = 2 + 24 * (peak / 255) ** 2
          bar.setAttribute("y", String((28 - height) / 2))
          bar.setAttribute("height", String(height))
        })
      },
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 250 : 60,
    )

    void context.resume().catch(() => undefined)
    onCleanup(() => {
      clearInterval(draw)
      source.disconnect()
      void context.close().catch(() => undefined)
    })
  })

  return (
    <div class="dictation-monitor">
      <span class="dictation-caption">{language.t("dictation.listening")}</span>
      <time dir="ltr">
        {Math.floor(seconds() / 60)}:{String(seconds() % 60).padStart(2, "0")}
      </time>
      <svg ref={graph} viewBox="0 0 96 28" aria-hidden="true" preserveAspectRatio="none">
        {Array.from({ length: 24 }, (_, i) => (
          <rect x={4 * i} y="13" width="2.6" height="2" rx="1.3" />
        ))}
      </svg>
    </div>
  )
}
