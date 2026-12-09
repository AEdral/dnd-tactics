# Playing online

The DM plays from their own Behold (Docker, Helm or `node server.js`), where campaigns, maps, heroes and the
5etools data live. For an online game the DM's app sends the fight to a small **session server** on Cloudflare; the
players open a link to the **players' page** on GitHub Pages and play from any computer or phone, with nothing to
install.

```
 DM's app (your computer)            session server (Cloudflare, free)          players (browser / phone)
 campaigns · maps · heroes   ──────►  one game per session:                ◄────  https://aedral.github.io/dnd-tactics/play/?…
 5etools data · art pack     ◄──────  rules, AI, who sees what                     name → pick a hero → play
 (builds fights, saves the            deleted when the DM ends it
  party back into the campaign)       or after 6 hours unused
```

- The session server keeps **only the game in progress**: the map, the creatures, the heroes and the pictures they
  use. No accounts, no campaigns. When the DM ends the session (or nobody uses it for 6 hours, or after 48 hours)
  it is deleted.
- Hit points, spell slots and won fights go back into the campaign on the DM's computer a few seconds after every
  change, and once more when the session ends.
- Monsters are moved by the session server (AI), so the game goes on even if the DM's computer sleeps; adding
  creatures or heroes, *Next fight* and *Reset* need the DM's app (it has the bestiary and the library).

## What Cloudflare is (in two lines)

Cloudflare runs small programs ("Workers") on its servers around the world. A **Durable Object** is a Worker with a
memory of its own: here, one per online game. The free plan is enough for a group of friends: 100,000 requests and
13,000 GB-s of running time a day (a game uses a few thousand of each per evening), and the objects sleep while
nobody acts.

## The easy ways (from the DM app: menu top right → Online play…)

- **Play on AEdral's server**: write your name (and how the author knows you) and press *Ask for access*. The author
  gets an e-mail with *Allow* / *Refuse*; as soon as he allows it, your app connects by itself (the window shows it).
- **Create your own server**: press *Create my server*. A browser window opens to log in to Cloudflare (a free account:
  create it there if you have none); then the app publishes the session server on your account and saves its address.
  Needs Node's `npx` (it comes with Node) and internet. If Cloudflare says your account has no `workers.dev` address
  yet, open *Workers & Pages* in the dashboard once and press *Create my server* again.

## For the owner: allowing other DMs by e-mail, step by step

Other DMs press *Ask for access* in their app; you get an e-mail with **Allow** / **Refuse**; when you allow it, their
app connects by itself with a key of its own. To turn it on (once, about 10 minutes):

1. **Your session server must be v0.26 or later.** Push a tag (e.g. `v0.29.0`): the release workflow publishes the
   session server with the request register. Check by opening `https://<your server>/health` in the browser: it must
   show `"access": {… "registry": true …}`.
2. **An account on [Resend](https://resend.com)** (free, 100 e-mails a day), the service that sends the e-mails.
   Sign up **with the address that must receive the requests** (e.g. your Gmail): without a domain of your own,
   Resend's test sender (`onboarding@resend.dev`) only delivers to the address of the Resend account itself.
   Then *API Keys → Create API Key* (permission *Sending access*) and copy the key (`re_…`): it is shown only once.
3. **The settings of the session server.** Cloudflare dashboard → *Workers & Pages* → `dnd-tactics-sessions` →
   *Settings* → *Variables and Secrets* → *Add*, type **Secret** for all of them, then *Deploy*:

   | Name | Value |
   |---|---|
   | `ACCESS` | `approval` |
   | `ADMIN_KEY` | a long random text (e.g. from a password generator): it signs the Allow / Refuse links |
   | `OWNER_EMAIL` | the address of the Resend account (where the requests arrive) |
   | `RESEND_API_KEY` | the `re_…` key of step 2 |
   | `CREATE_KEY` | your own key, so that your app doesn't have to ask: another long random text |

   Secrets stay there across releases. (Or from a terminal, in `worker/`: `npx wrangler secret put ACCESS` and so on.)
4. **Your own app:** *Online play → Advanced*: session server `https://<your server>`, *Create key* = the `CREATE_KEY`
   of step 3. Save. (With `ACCESS = approval` even your app needs a key.)
5. **Check:** open `https://<your server>/health`: `"mail": true` means everything is in place. If a key is missing,
   the DM who asks sees which one (*the e-mail could not be sent: the server is missing …*), and the request is saved anyway.
6. **Try it** from another DM account (another computer, or a second account on yours pointing to your server): the
   e-mail arrives in a few seconds; look in *Spam* the first time and mark it as *Not spam*.

The address the apps ask is written in `lib/online.js` (`OFFICIAL`, default `https://dnd-tactics-sessions.aedral.workers.dev`);
another one can be set with the environment variable `OFFICIAL_SERVER` when starting the DM's app.

Managing the keys (with `x-admin-key: <ADMIN_KEY>`):

```
curl -H "x-admin-key: $ADMIN_KEY" https://<your server>/api/access/list                       # requests and keys
curl -H "x-admin-key: $ADMIN_KEY" -X POST -d '{"key":"u-…"}' https://<your server>/api/access/revoke   # take a key back
```

Without `ACCESS = approval` (and without `CREATE_KEY`) anyone who knows the address can open sessions.

**Why doesn't the e-mail arrive?**

| What you see | What to do |
|---|---|
| `/health` has no `access`, or `"registry": false` | the server is older than v0.26: push a new tag |
| *the server is missing: …* in the DM's window | add that secret (step 3) and *Deploy* |
| *Resend answered 403* | the Resend account is not on `OWNER_EMAIL`'s address, or the key has no sending access |
| *Resend answered 401* | the `RESEND_API_KEY` is wrong (copy it again: it starts with `re_`) |
| no error, no e-mail | look in Spam; on Resend → *Emails* you see every e-mail sent and whether it was delivered |

## Create your own server (for any DM)

- **From the app** (easiest): *Online play → Create your own server → Create my server*. Needs Node's `npx` and
  internet; a browser window opens to log in to Cloudflare (create a free account there), then the session server is
  published on your account and its address saved. Your app then uses your server (open: no key).
- **By hand from a terminal**, in the `worker/` folder of the code:
  ```
  npx wrangler@4 login      # opens the browser: log in to (or create) your Cloudflare account
  npx wrangler@4 deploy     # publishes the session server; it prints its address (https://dnd-tactics-sessions.<you>.workers.dev)
  ```
  Then *Online play → Advanced → Session server* = that address. If Cloudflare says your account has no
  `workers.dev` subdomain yet, open *Workers & Pages* in the dashboard once (it creates it) and deploy again.
- **With GitHub releases** (updates by themselves at every tag): the section below.

## One-time setup by hand, with GitHub releases (about 10 minutes)

1. **Create a Cloudflare account** (free): <https://dash.cloudflare.com/sign-up>. Confirm the e-mail.
2. Open **Workers & Pages** in the dashboard once: Cloudflare gives your account a `workers.dev` subdomain
   (e.g. `aedral.workers.dev`; you can change it there with *Change*).
3. **Account ID**: in *Workers & Pages* (or on the account's home page) copy the *Account ID*.
4. **API token**: top right → *My Profile* → *API Tokens* → *Create Token* → template **Edit Cloudflare Workers** →
   *Use template* → under *Account Resources* choose your account (and *All zones*) → *Continue to summary* →
   *Create Token*. Copy the token: it is shown once.
5. In GitHub: **AEdral/dnd-tactics → Settings → Secrets and variables → Actions → New repository secret**, twice:
   - `CLOUDFLARE_API_TOKEN` = the token
   - `CLOUDFLARE_ACCOUNT_ID` = the account ID
6. Release: push a tag (`git tag v0.18.0 && git push origin v0.18.0`). The workflow *Release* now also runs the job
   **sessions**, which deploys the session server; its summary shows the address, e.g.
   `https://dnd-tactics-sessions.aedral.workers.dev`. The job **pages** publishes the players' page at
   `https://aedral.github.io/dnd-tactics/play/`.
7. In your Behold: **DM home → menu (top right) → Online play…** → paste the session server address,
   check the players' page address → *Test the server* → *Save*.

Without the two secrets the release works as before and simply skips the session server.

## Playing

1. Open the campaign board and press **Online** on a fight (▷ is still the game on your own server, for players on your
   network). The app builds the fight, sends it and its pictures to the session server and opens the game.
2. **⋯ → Copy player link** and send it to the players. They write their name, tap their hero (on the map or in the
   turn order) and *Play this hero*.
3. Play as usual. In the **⋯** menu:
   - **↻ New player link**: the old link stops working and whoever is in the game with it is sent out; send the
     new link only to the players you want.
   - **End online session**: the party is saved into the campaign and the session is deleted.
4. *Next fight ▶* continues in the same session (same link). The board shows a bar while a session is open
   (open the game, player link, new link, end).

## Options

- **Only your app can open sessions**: give the Worker a secret `CREATE_KEY` (Cloudflare dashboard → Workers &
  Pages → `dnd-tactics-sessions` → Settings → Variables and Secrets → add a *Secret*), and put the same value in
  *Online play → Create key*.
- **Session lifetime**: `SESSION_IDLE_HOURS` (6) and `SESSION_MAX_HOURS` (48) in `worker/wrangler.jsonc`.
- **Without Cloudflare**: `node worker/dev.js` runs the same session server on Node (port 8787, sessions in memory).
  Put its public address in *Online play*. Players' page: any static copy of `node tools/build-play.js <folder>`.
- **Deploy by hand**: `cd worker && npx wrangler login && npx wrangler deploy`.

## Notes

- The tokens and the map art of the game are sent to the session server shrunk (WebP, at most 512 px; map art
  1024 px) and are deleted with the session. The players see them only through the link.
- Players can't bring new characters online: the DM adds them (*Add character* / *Import character*).
- The session server's code is `worker/index.js`; the rules and the AI are the same files as the DM's app
  (`lib/session.js`, `lib/engine.js`, `lib/ai.js`).
