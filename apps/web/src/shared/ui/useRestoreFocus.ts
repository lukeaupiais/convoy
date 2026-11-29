import { useEffect } from 'react';

// Dialogs move focus inside as they mount, so remember the last element focused outside one.
let lastOutsideDialog: HTMLElement | null = null;
if (typeof document !== 'undefined')
  document.addEventListener(
    'focusin',
    (event) => {
      const target = event.target;
      if (target instanceof HTMLElement && !target.closest('[role="dialog"], dialog'))
        lastOutsideDialog = target;
    },
    true,
  );

/** While `open` is true, remember what had focus before; when it closes, put focus back there. */
export function useRestoreFocus(open: boolean) {
  useEffect(() => {
    if (!open) return;
    const opener = lastOutsideDialog;
    return () => {
      requestAnimationFrame(() => {
        if (opener?.isConnected && document.activeElement === document.body) opener.focus();
      });
    };
  }, [open]);
}
