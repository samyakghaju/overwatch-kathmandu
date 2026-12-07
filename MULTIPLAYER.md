# Online multiplayer: game on Vercel, server on Render

Vercel only serves static files, so the multiplayer server (`server.js`) runs
on Render's free plan and the game connects to it.

## 1. Put the project on GitHub
Both Render and Vercel deploy from a GitHub repo.

## 2. Deploy the server to Render (free)
1. https://dashboard.render.com → **New** → **Blueprint** → pick the repo.
   Render reads `render.yaml` and creates the `claude-of-duty-mp` web service.
   (Or **New → Web Service**: Build `npm install --omit=dev`, Start `node server.js`,
   Instance type **Free**.)
2. When it's live, copy its URL, e.g. `https://claude-of-duty-mp.onrender.com`.
   Opening `<url>/health` should show `{"ok":true,...}`.

## 3. Deploy the game to Vercel
1. https://vercel.com/new → import the same repo (Vite is detected; `vercel.json` sets it).
2. **Environment Variables** → add
   `VITE_MP_URL` = `https://claude-of-duty-mp.onrender.com` (your Render URL).
3. Deploy. If you add/change the variable later, **redeploy** — it is baked in at build time.

## 4. (Optional) lock the server to your site
On Render → service → **Environment** → `ALLOWED_ORIGINS` =
`https://your-game.vercel.app` (comma-separate several; `.vercel.app` allows all
Vercel preview URLs too). Empty = any site may connect.

## How players play together
- **Public match:** leave the room code blank and press **Join match**.
- **With friends:** Multiplayer → **New private room** → **Copy invite link** →
  send it. The link (`your-game.vercel.app/?room=K7Q2M`) opens straight to the
  room. Or just tell them the code to type in.
- The first player into an empty room picks the map and mode.
- Up to 12 players per room; any number of rooms.

## Free-plan notes
- Render's free server **sleeps after ~15 min with nobody connected**. The next
  visitor wakes it, which takes ~30–60 s — the menu says "Waking up the server…".
- The server restarts on every deploy and sometimes on its own; matches in
  progress end and players reconnect automatically.
- Upgrade to a paid Render instance (~$7/mo) for an always-on server.

## Local play still works
`npm run dev`, `npm run host` (same Wi-Fi) and `npm run online` (Cloudflare link)
run the same server inside Vite. Room codes work there too.
