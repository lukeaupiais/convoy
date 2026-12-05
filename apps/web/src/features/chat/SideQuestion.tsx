import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { command } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';
import { MessageText } from './MessageText';
import './side-question.css';

/**
 * A quick question about the chat, like Claude Code's side chat (/btw): the agent answers
 * from the conversation so far, and neither the question nor the answer joins the chat.
 */
export function SideQuestion({ sessionId, close }: { sessionId: string; close: () => void }) {
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState('');
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  async function ask() {
    const text = question.trim();
    if (!text || busy) return;
    setBusy(true);
    setError('');
    setAnswer('');
    setAsked(text);
    try {
      await command('claim', { sessionId, label: 'Web chat' });
      const { result } = await command('askAside', { sessionId, question: text });
      setAnswer(result.answer);
      setQuestion('');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="side-question"
      aria-label="Side question"
      onKeyDown={(e) => {
        if (e.key === 'Escape') close();
      }}
    >
      <header>
        <strong>Side question</strong>
        <small>Not added to the chat</small>
        <button type="button" aria-label="Close side question" onClick={close}>
          <X size={14} />
        </button>
      </header>
      {asked && (
        <div className="side-question-answer" aria-live="polite">
          <p className="side-question-asked">{asked}</p>
          {busy ? (
            <p className="side-question-thinking">Thinking…</p>
          ) : (
            answer && <MessageText text={answer} />
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <input
          ref={input}
          aria-label="Ask a side question"
          placeholder="Ask about this chat…"
          value={question}
          maxLength={4000}
          onChange={(e) => setQuestion(e.target.value)}
        />
      </form>
    </section>
  );
}
