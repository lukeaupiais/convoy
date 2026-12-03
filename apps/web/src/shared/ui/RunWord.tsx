import { runTone, type RunWord as Word } from '../lib/run-state';
import './run-word.css';

/** A run's state word with a small coloured dot, the same on every screen. */
export function RunWord({ word, className = '' }: { word: Word; className?: string }) {
  return <span className={`run-word is-${runTone(word)} ${className}`.trim()}>{word}</span>;
}
