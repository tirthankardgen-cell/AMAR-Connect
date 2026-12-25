'use client';
import { useEffect, useState } from 'react';

export function useDebouncedValue<T>(value: T, delayMs = 240): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const wait = value === '' || delayMs <= 0 ? 0 : delayMs;
    const timer = setTimeout(() => setDebounced(value), wait);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return value === '' || delayMs <= 0 ? value : debounced;
}
