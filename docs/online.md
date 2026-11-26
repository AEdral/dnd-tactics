# Playing online

The DM plays from their own D&D Tactics (Docker, Helm or `node server.js`), where campaigns, maps, heroes and the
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

## One-time setup (about 10 minutes)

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
7. In your D&D Tactics: **DM home → menu (top right) → Online play…** → paste the session server address,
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
