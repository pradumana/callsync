# CallSync — Deployment Guide

## Live URLs

| Service | URL |
|---|---|
| **Backend API** | https://backend-mocha-rho-74.vercel.app |
| **Web App** | https://web-nine-nu-49.vercel.app |
| **Supabase** | https://eoiznvaxqoprnsdsdyvm.supabase.co |

This guide takes you from zero to a live backend, live web app, and downloadable Android APK.

---

## 1. Supabase setup (5 minutes)

1. Go to https://supabase.com → **New project**
2. Choose a name, strong password, and nearest region
3. Wait ~2 minutes for provisioning
4. Go to **Project Settings → API** and copy:
   - **Project URL** → `https://xxxx.supabase.co`
   - **anon public** key → long `eyJ…` string
   - **service_role** key → another long `eyJ…` string (keep secret)
5. Go to **SQL Editor** → paste the full contents of `backend/supabase/schema.sql` → click **Run**
6. Go to **Authentication → Providers** → confirm **Email** provider is enabled (it is by default)
7. Optional but recommended: go to **Realtime** → enable replication for tables `campaigns`, `contacts`, `call_attempts`

---

## 2. Deploy the backend (Railway — free tier)

### Option A: Railway (recommended, 1-click deploy)

1. Push this repo to GitHub (or just the `backend/` folder)
2. Go to https://railway.app → **New Project → Deploy from GitHub**
3. Select the repo; set **Root Directory** to `backend`
4. Railway auto-detects Node. Set the **Start Command** to:
   ```
   npm run build && npm start
   ```
5. Add environment variables in Railway dashboard:
   ```
   PORT=4000
   SUPABASE_URL=https://xxxx.supabase.co
   SUPABASE_ANON_KEY=eyJ...
   SUPABASE_SERVICE_ROLE_KEY=eyJ...
   ```
6. Deploy. Railway gives you a URL like `https://callsync-backend.up.railway.app`

### Option B: Render

1. New Web Service → connect GitHub → root dir `backend`
2. Build command: `npm install && npm run build`
3. Start command: `node dist/index.js`
4. Add the same 4 env vars
5. Deploy → get a URL like `https://callsync-backend.onrender.com`

---

## 3. Deploy the web app (Vercel — free tier)

1. Go to https://vercel.com → **Add New Project → Import Git Repository**
2. Set **Root Directory** to `web`
3. Framework preset: **Vite**
4. Add environment variables:
   ```
   VITE_SUPABASE_URL=https://xxxx.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...
   VITE_API_URL=https://your-railway-url.up.railway.app
   ```
5. Deploy → get a URL like `https://callsync-web.vercel.app`

---

## 4. Build the Android APK (EAS Build)

### Prerequisites
- Expo account: https://expo.dev (free)
- EAS CLI already installed: `eas --version`

### Steps

```bash
cd mobile

# 1. Create your .env file
cp .env.example .env
```

Edit `mobile/.env`:
```
EXPO_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJ...
EXPO_PUBLIC_API_URL=https://your-railway-url.up.railway.app
```

```bash
# 2. Log in to Expo
eas login

# 3. Link to an EAS project (creates one if needed)
eas project:init

# 4. Build the APK (runs in Expo's cloud — no Android Studio needed)
eas build -p android --profile preview
```

This takes ~5-10 minutes. When done, EAS prints a download URL for the `.apk` file.

Install it on your Android device:
- Download the APK link on your phone
- Go to Settings → Security → enable "Install from unknown sources"
- Open the downloaded APK

---

## 5. Test the full flow

1. Open the web app → register an account
2. Upload a sample Excel file (Name / Phone / Remarks columns)
3. Open the Android app → log in with the same account
4. Tap your campaign → Start Calling
5. Tap "Call Now" → native dialer opens
6. Come back → log the outcome + remarks
7. Go back to web → verify the call attempt appeared (Realtime sync)
8. Click "Download Excel" on web → verify Remarks2 column has your remarks

---

## 6. Update the APK after code changes

```bash
cd mobile

# Bump versionCode in app.json (android.versionCode: 2, 3, …)

eas build -p android --profile preview
```

---

## Environment variable summary

| File | Variable | Value |
|------|----------|-------|
| backend/.env | SUPABASE_URL | Your project URL |
| backend/.env | SUPABASE_ANON_KEY | anon/public key |
| backend/.env | SUPABASE_SERVICE_ROLE_KEY | service_role key |
| web/.env | VITE_SUPABASE_URL | Your project URL |
| web/.env | VITE_SUPABASE_ANON_KEY | anon/public key |
| web/.env | VITE_API_URL | Deployed backend URL |
| mobile/.env | EXPO_PUBLIC_SUPABASE_URL | Your project URL |
| mobile/.env | EXPO_PUBLIC_SUPABASE_ANON_KEY | anon/public key |
| mobile/.env | EXPO_PUBLIC_API_URL | Deployed backend URL |
