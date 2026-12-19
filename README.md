![Auth System](docs/showcase/banner.jpg)

# Sign-in and registration

[Sign-up page](public/signup/signup.html) · [Sign-in page](public/signin/signin.html) · [Tests](test/auth.test.js)

A JavaScript project exploring how account registration, sign-in and profile pages connect to a Node.js API. The browser interface lives under `public/`. The backend handles database access and authentication requests.

[Open the website](https://login.vishant.me/)

![Sign-in and registration welcome screen](docs/showcase/screen.jpg)

### Account services

```mermaid
flowchart LR
  Browser[Sign-up and sign-in pages] --> API[Node.js API]
  API --> Limits[Request limits]
  API --> DB[(PostgreSQL)]
  API --> Google[Google sign-in]
  API --> Providers[Email via Resend]
```

### Run locally

Use Node.js and npm. From the root of the repository, run:

```sh
npm ci
npm test
node dev.js
```

Open [registration](http://localhost:3000/signup/signup.html) or [sign-in](http://localhost:3000/signin/signin.html). The local server reads `PORT` if you need a different port.

### Configuration

Set environment variables in the server process before testing connected features. Use a separate development database and test accounts.

| Feature | Configuration |
| --- | --- |
| Database | `DATABASE_URL` |
| Google sign-in | `GOOGLE_CLIENT_ID` |
| Email | `RESEND_API_KEY` |

The first API request upgrades the users table and creates the authentication grants table. Existing plaintext codes are cleared. Verification must finish in the browser that requested the code within ten minutes. The browser receives a random HttpOnly session cookie after authentication. Sessions expire after twelve hours. Password resets invalidate all previous sessions. Google sign-in requires a matching Google subject for existing accounts.

Read [the API handler](api/index.js), [database adapter](api/db.js) and [authentication limits](lib/auth-limits.js) together when tracing a request. Keep credentials out of browser scripts. The database reset utility is destructive and is not part of normal startup.

---

[☕ Buy me a coffee](https://payments.vishant.me/) — Powered by my own self-hosted UPI payment verification system.
