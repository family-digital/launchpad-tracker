import { useEffect, useState, type ReactNode } from 'react';

/** How long a message stays in the region once said, so a reader moving by line does not find a pile of old ones. */
const KEEP_MS = 7000;

/** Set by the one mounted `Announcer`; `null` until then. */
let say: ((message: string) => void) | null = null;
let next = 0;

/** Say something to a screen reader without moving its focus (WCAG 4.1.3), through the one polite live region. */
export function announce(message: string) {
  if (message.trim()) say?.(message);
}

/**
 * The live region, mounted once at the root, so it is in the page before anything is said into it: a region added
 * together with its words is not announced at all. Each message is a new line, read as an addition, which leaves
 * after `KEEP_MS`.
 */
export function Announcer() {
  const [lines, setLines] = useState<readonly { id: number; text: string }[]>([]);
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    say = (text) => {
      const id = (next += 1);
      setLines((now) => [...now, { id, text }]);
      const timer = setTimeout(() => {
        timers.delete(timer);
        setLines((now) => now.filter((line) => line.id !== id));
      }, KEEP_MS);
      timers.add(timer);
    };
    return () => {
      timers.forEach(clearTimeout);
      say = null;
    };
  }, []);
  return (
    <div data-lt-announcer role="status" aria-live="polite">
      {lines.map((line) => (
        <div key={line.id}>{line.text}</div>
      ))}
    </div>
  );
}

/**
 * Where a toast sits: fixed to the window's foot, centred, over every page. The strip it floats in takes no pointer,
 * so the page under it stays pressable beside the toast.
 */
export function ToastFrame({ children }: { children: ReactNode }) {
  return (
    <div style={{ position: 'fixed', left: 16, right: 16, bottom: 24, display: 'flex', justifyContent: 'center', pointerEvents: 'none', zIndex: 90 }}>
      <div style={{ pointerEvents: 'auto', maxWidth: '100%' }}>{children}</div>
    </div>
  );
}
