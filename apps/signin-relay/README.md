# Sign-in relay

Some services, Google among them, don't let an app register itself for sign-in, so
each Convoy install would need its own OAuth app before anyone could press Connect.
The relay holds one shared OAuth app per service and every install signs in through
it, so Connect is one click.

The relay keeps no state and stores no tokens. The install's PKCE challenge goes to
the service untouched, so a code is useless without the verifier that only the
install holds. The relay adds the shared app's secret when the install trades a code
or a refresh token for tokens. When the code goes back to an install that isn't on
loopback, the person confirms its address first.

Run it with `node apps/signin-relay/src/server.mjs`. Settings:

| Variable | Meaning |
| --- | --- |
| `RELAY_ORIGIN` | The relay's public HTTPS address. Google redirects to `RELAY_ORIGIN/google/callback`. |
| `RELAY_STATE_KEY` | A random key of 32 or more characters that signs the sign-in state. |
| `RELAY_GOOGLE_CLIENT_ID`, `RELAY_GOOGLE_CLIENT_SECRET` | The shared Google OAuth app (Web application). |
| `RELAY_ALLOWED_ORIGINS` | Optional comma list of install addresses allowed besides loopback. Empty allows any HTTPS install. |
| `RELAY_PORT`, `RELAY_LISTEN_HOST` | Where it listens (default `127.0.0.1:4319`). |

Installs use it when `CONVOY_SIGNIN_RELAY` is set to the relay's address and the
workspace hasn't set its own sign-in app for that plugin.
