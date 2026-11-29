import { useEffect, useState, type InputHTMLAttributes } from 'react';
import { parseList } from '../lib/list';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: readonly string[];
  onChange: (value: string[]) => void;
};

/** A text input for a comma-separated list that keeps what was typed, commas included. */
export function ListInput({ value, onChange, ...props }: Props) {
  const joined = value.join(', ');
  const [text, setText] = useState(joined);
  useEffect(() => {
    setText((current) => (parseList(current).join(', ') === joined ? current : joined));
  }, [joined]);
  return (
    <input
      {...props}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(parseList(event.target.value));
      }}
    />
  );
}
