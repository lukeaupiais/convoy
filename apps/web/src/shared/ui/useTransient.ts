import { useEffect, useState } from 'react';

/** A value that clears itself after a moment, for brief feedback such as “Copied”. */
export function useTransient<T>(ms = 2000) {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    if (value === undefined) return;
    const timer = setTimeout(() => setValue(undefined), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return [value, setValue] as const;
}
