import { confirmAction } from '../../shared/ui/ConfirmDialog';

/** Every "Cancel run" button asks the same question before it stops a run. */
export const confirmCancelRun = () =>
  confirmAction('Cancel this run? Its copy of the code and its chat are kept.', {
    confirmLabel: 'Cancel run',
    cancelLabel: 'Keep running',
  });
