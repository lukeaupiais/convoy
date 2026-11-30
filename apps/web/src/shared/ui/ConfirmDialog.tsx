import { useEffect, useRef, useState } from 'react';
import './confirm-dialog.css';

type ConfirmRequest = {
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger: boolean;
  resolve: (confirmed: boolean) => void;
};

let showRequest: ((request: ConfirmRequest) => void) | null = null;

/**
 * Ask before an action that can't be undone. Resolves true when the person confirms.
 * Falls back to the browser prompt only when no ConfirmHost is mounted.
 */
export function confirmAction(
  message: string,
  {
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    danger = true,
  }: { confirmLabel?: string; cancelLabel?: string; danger?: boolean } = {},
): Promise<boolean> {
  if (!showRequest) return Promise.resolve(window.confirm(message));
  const show = showRequest;
  return new Promise((resolve) => show({ message, confirmLabel, cancelLabel, danger, resolve }));
}

/** Mounted once at the app root; shows one confirmation at a time. */
export function ConfirmHost() {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    showRequest = (next) =>
      setRequest((current) => {
        current?.resolve(false);
        return next;
      });
    return () => {
      showRequest = null;
    };
  }, []);
  useEffect(() => {
    if (request && !dialog.current?.open) dialog.current?.showModal();
    if (!request && dialog.current?.open) dialog.current.close();
  }, [request]);
  const finish = (confirmed: boolean) => {
    request?.resolve(confirmed);
    setRequest(null);
  };
  return (
    <dialog
      ref={dialog}
      className="confirm-dialog"
      aria-labelledby="confirm-dialog-message"
      onCancel={(event) => {
        event.preventDefault();
        finish(false);
      }}
    >
      {request && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            finish(true);
          }}
        >
          <p id="confirm-dialog-message">{request.message}</p>
          <div className="confirm-dialog-actions">
            <button
              type="button"
              className="secondary"
              autoFocus={request.danger}
              onClick={() => finish(false)}
            >
              {request.cancelLabel}
            </button>
            <button
              type="submit"
              className={request.danger ? 'secondary confirm-dialog-danger' : 'primary'}
              autoFocus={!request.danger}
            >
              {request.confirmLabel}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
