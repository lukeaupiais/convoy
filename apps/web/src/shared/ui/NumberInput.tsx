import { useEffect, useState, type InputHTMLAttributes } from 'react';
import { clampWhole, parseWhole } from '../lib/number';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'min' | 'max'> & {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
};

/** A whole-number input that lets people type freely and brings the value into range on blur. */
export function NumberInput({ value, min, max, onChange, onBlur, ...props }: Props) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText((current) => (parseWhole(current, min, max) === value ? current : String(value)));
  }, [value, min, max]);
  return (
    <input
      {...props}
      type="number"
      min={min}
      max={max}
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        const next = parseWhole(event.target.value, min, max);
        if (next !== undefined) onChange(next);
      }}
      onBlur={(event) => {
        const next = clampWhole(event.target.value, min, max);
        setText(String(next));
        if (next !== value) onChange(next);
        onBlur?.(event);
      }}
    />
  );
}
