![Auth System](docs/showcase/banner.png)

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
  API --> Providers[Email and SMS]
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
| SMS | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` |
| Email | `SENDGRID_API_KEY` |

Read [the API handler](api/index.js), [database adapter](api/db.js) and [authentication limits](lib/auth-limits.js) together when tracing a request. Keep credentials out of browser scripts. The database reset utility is destructive and is not part of normal startup.
