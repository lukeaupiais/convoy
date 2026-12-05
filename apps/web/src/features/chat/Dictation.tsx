import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';

/** The browser's speech recognition, which Chrome, Edge and Safari have under a prefix. */
type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult:
    | ((event: {
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognitionClass = new () => Recognition;

function recognitionClass(): RecognitionClass | undefined {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionClass;
    webkitSpeechRecognition?: RecognitionClass;
  };
  // Microphones only work on https or localhost.
  return window.isSecureContext ? (w.SpeechRecognition ?? w.webkitSpeechRecognition) : undefined;
}

const errors: Record<string, string> = {
  'not-allowed': 'Microphone access is blocked. Allow it in the browser’s site settings.',
  'service-not-allowed': 'This browser doesn’t allow dictation here.',
  'audio-capture': 'No microphone was found.',
  network: 'Dictation needs the browser’s speech service, which can’t be reached.',
};

/**
 * Dictation for the chat composer: speech goes into the message as you talk, after what was
 * already typed. Hidden where the browser has no speech recognition.
 */
export function Dictation({
  draft,
  onDraft,
  onError,
  disabled,
}: {
  draft: string;
  onDraft: (text: string) => void;
  onError: (message: string) => void;
  disabled?: boolean;
}) {
  const [Speech] = useState(recognitionClass);
  const [since, setSince] = useState<number>();
  const [, tick] = useState(0);
  const recognition = useRef<Recognition | null>(null);
  const before = useRef('');

  useEffect(() => {
    if (since === undefined) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [since]);
  useEffect(() => () => recognition.current?.abort(), []);
  // Sending empties the message; stop listening so the next words don't refill it.
  useEffect(() => {
    if (!draft) recognition.current?.abort();
  }, [draft]);
  if (!Speech) return null;

  function start() {
    const r = new Speech!();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language;
    before.current = draft && !/\s$/.test(draft) ? `${draft} ` : draft;
    r.onresult = (event) => {
      const heard = Array.from(event.results, (result) => result[0].transcript).join('');
      onDraft(before.current + heard.trimStart());
    };
    r.onerror = (event) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted')
        onError(errors[event.error] ?? `Dictation stopped: ${event.error}.`);
    };
    r.onend = () => {
      recognition.current = null;
      setSince(undefined);
    };
    recognition.current = r;
    r.start();
    setSince(Date.now());
  }

  const listening = since !== undefined;
  const seconds = listening ? Math.floor((Date.now() - since) / 1000) : 0;
  return (
    <>
      {listening && (
        <span className="dictation-status" role="status">
          <i aria-hidden />
          Listening {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
        </span>
      )}
      <button
        type="button"
        className={`icon-button dictation${listening ? ' listening' : ''}`}
        aria-label={listening ? 'Stop dictation' : 'Dictate'}
        title={listening ? 'Stop dictation' : 'Dictate'}
        aria-pressed={listening}
        disabled={disabled && !listening}
        onClick={() => (listening ? recognition.current?.stop() : start())}
      >
        {listening ? <Square size={14} /> : <Mic size={17} />}
      </button>
    </>
  );
}
