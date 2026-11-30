import { useState } from 'react';
import { command, type RuntimeCommandInputMap } from '../../shared/api/runtime';
import { errorMessage } from '../../shared/lib/error';

export function SkillSaveRecovery({
  target,
  disabled,
  onResolved,
  onError,
}: {
  target: RuntimeCommandInputMap['inspectSkillMutation'];
  disabled: boolean;
  onResolved: () => void;
  onError: (message: string) => void;
}) {
  const [pending, setPending] = useState<'' | 'check' | 'keep'>('');
  const busy = pending !== '';
  const [inspection, setInspection] = useState<{
    requestId?: string;
    digest: string | null;
    diagnostic?: string;
  } | null>(null);
  return (
    <div className="skill-revision-notice" role="status">
      <span>Not sure the save went through. Check before trying again.</span>
      <button
        type="button"
        className="secondary"
        disabled={disabled || busy}
        onClick={async () => {
          setPending('check');
          try {
            const { result } = await command('inspectSkillMutation', target);
            setInspection({
              requestId: result.pending?.requestId,
              digest: result.current?.digest ?? null,
              diagnostic: result.diagnostic,
            });
            if (result.status === 'observed') onResolved();
          } catch (e) {
            onError(errorMessage(e));
          } finally {
            setPending('');
          }
        }}
      >
        {pending === 'check' ? 'Checking…' : 'Check save'}
      </button>
      {inspection?.requestId && (
        <button
          type="button"
          className="secondary"
          disabled={disabled || busy}
          onClick={async () => {
            setPending('keep');
            try {
              await command('reconcileSkillMutation', {
                ...target,
                requestId: inspection.requestId!,
                expectedDigest: inspection.digest,
              });
              onResolved();
            } catch (e) {
              onError(errorMessage(e));
            } finally {
              setPending('');
            }
          }}
        >
          {pending === 'keep' ? 'Keeping…' : 'Keep what’s there now'}
        </button>
      )}
      {inspection?.diagnostic && <span>{inspection.diagnostic}</span>}
    </div>
  );
}
