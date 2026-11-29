# SourceNotebook Shared Archive Proxy (Free Cloudflare Worker)

This tiny Worker (`100,000` free requests/day) holds your 9 Google Cloud project API keys **privately on Cloudflare's servers** behind a simple **access passcode**, so colleagues can query your `archive.db` File Search Stores via `https://medicoforever.github.io/notebook/` without ever seeing your API keys.

## How Friends Can Use It
1. **Passcode Only (Zero API key needed on friend's side):**
   Friend enters your Worker URL + Passcode inside **Add Gemini Key -> Shared Archive.db Proxy**. The Worker fetches matching reports from the 9 `archive.db` File Search Stores *and* runs answer generation cleanly across your rotated keys.
2. **Hybrid Mode (Recommended when sharing widely):**
   Friend pastes **their own single Gemini API key** + your Worker URL + Passcode. The Worker uses your 9 keys *only* to retrieve matched `archive.db` passages, while the friend's own key pays for the final answer generation (`Gemini 4 Hydrogen`, `3.8 Flash`, `Robotics ER 2`, etc.). *(Set `ALLOW_FULL_PROXY = "false"` in `wrangler.toml` to enforce Hybrid Mode strictly.)*

---

## 3-Step Free Deployment (~2 Minutes)

### Step 1: Deploy the Worker
From inside this `cloudflare-worker/` folder:
```bash
npx wrangler login
npx wrangler deploy
```
*(Or create a free Worker in the Cloudflare Dashboard -> Workers & Pages -> paste the contents of `worker.js`.)*

### Step 2: Add Your Two Encrypted Secrets
Run these two commands (you will be prompted securely so nothing is saved to Git):

1. Set a passcode to share with your team:
```bash
npx wrangler secret put ACCESS_PASSCODE
```

2. Paste your JSON key-mask map as `ARCHIVE_KEYS_JSON` (mapping each `keyMask` shown in `src/data/archiveStores.ts` to its full key):
```bash
npx wrangler secret put ARCHIVE_KEYS_JSON
```
Format:
```json
{
  "AQ.Ab8...2vlQ": "YOUR_FULL_KEY_1",
  "AQ.Ab8...i-OQ": "YOUR_FULL_KEY_2",
  "AQ.Ab8...wX3A": "YOUR_FULL_KEY_3",
  "AQ.Ab8...irNg": "YOUR_FULL_KEY_4",
  "AQ.Ab8...kbng": "YOUR_FULL_KEY_5",
  "AQ.Ab8...--Cw": "YOUR_FULL_KEY_6",
  "AQ.Ab8...hhFA": "YOUR_FULL_KEY_7",
  "AQ.Ab8..._dqw": "YOUR_FULL_KEY_8",
  "AQ.Ab8...ssFA": "YOUR_FULL_KEY_9"
}
```

### Step 3: Share Your Link!
Share your deployed Worker URL cleanly with auto-fill using `?proxy=`:
```
https://medicoforever.github.io/notebook/?proxy=https://sourcenotebook-archive-proxy.<your-subdomain>.workers.dev
```
Your friends just enter the **Passcode** once and can immediately query the full `archive.db` notebook!
