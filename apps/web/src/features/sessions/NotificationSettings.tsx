import { useState } from 'react';
import {
  notificationsSupported,
  showNotification,
  useNotificationPrefs,
} from './desktop-notifications';
import './notification-settings.css';

/** Settings > Notifications: desktop notifications from this browser. */
export function NotificationSettings() {
  const [prefs, setPrefs] = useNotificationPrefs();
  const [permission, setPermission] = useState(() =>
    notificationsSupported() ? Notification.permission : 'unsupported',
  );
  const blocked = permission === 'denied' || permission === 'unsupported';
  const on = prefs.enabled && permission === 'granted';
  async function toggle() {
    if (on) return setPrefs({ enabled: false });
    const answer = permission === 'granted' ? 'granted' : await Notification.requestPermission();
    setPermission(answer);
    setPrefs({ enabled: answer === 'granted' });
  }
  return (
    <section className="notification-settings">
      <h2>Notifications</h2>
      <p>Desktop notifications from this browser, shown while Convoy is in the background.</p>
      <div className="notification-row">
        <div>
          Desktop notifications
          <small>
            {permission === 'unsupported'
              ? 'This browser can’t show notifications.'
              : permission === 'denied'
                ? 'Blocked for this site. Allow notifications in the browser’s site settings.'
                : on
                  ? 'Allowed in this browser'
                  : 'Off'}
          </small>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Desktop notifications"
          className="notification-switch"
          disabled={blocked}
          onClick={() => void toggle()}
        />
      </div>
      <label className="notification-row">
        <div>
          When an agent needs you
          <small>A question, an approval, a mention, or anything new in your Inbox</small>
        </div>
        <input
          type="checkbox"
          disabled={!on}
          checked={prefs.needsYou}
          onChange={(e) => setPrefs({ needsYou: e.target.checked })}
        />
      </label>
      <label className="notification-row">
        <div>
          When an agent finishes
          <small>Chats, scheduled tasks and ticket runs, done or failed</small>
        </div>
        <input
          type="checkbox"
          disabled={!on}
          checked={prefs.finished}
          onChange={(e) => setPrefs({ finished: e.target.checked })}
        />
      </label>
      <div className="notification-row">
        <div>Send a test notification</div>
        <button
          type="button"
          className="secondary"
          disabled={!on}
          onClick={() => showNotification('Convoy', 'Notifications are on.', 'convoy-test')}
        >
          Test
        </button>
      </div>
    </section>
  );
}
