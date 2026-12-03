# CallSync — Simple Excel Calling Assistant

A full-stack calling assistant consisting of a web application and an Android application that share the same calling records via a shared Supabase backend.

## Project Structure

```
callsync/
├── backend/          # Node.js + Express + TypeScript API
├── web/              # React + TypeScript + Tailwind CSS
├── mobile/           # React Native + Expo + TypeScript
└── README.md
```

---

## Prerequisites

- Node.js >= 18
- npm >= 9
- Expo CLI: `npm install -g expo-cli`
- EAS CLI: `npm install -g eas-cli`
- A [Supabase](https://supabase.com) project

---

## Supabase Setup

### 1. Create a Supabase Project

Go to [supabase.com](https://supabase.com), create a new project, and note:
- **Project URL** (e.g. `https://xxxx.supabase.co`)
- **Anon Key** (public)
- **Service Role Key** (keep secret — backend only)

### 2. Run the Database Schema

Open the **Supabase SQL Editor** and run the contents of `backend/supabase/schema.sql`.

---

## Environment Variables

### Backend (`backend/.env`)
```
PORT=4000
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
JWT_SECRET=your-supabase-jwt-secret
```

### Web (`web/.env`)
```
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
VITE_API_URL=http://localhost:4000
```

### Mobile (`mobile/.env`)
```
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
EXPO_PUBLIC_API_URL=http://YOUR_LOCAL_IP:4000
```
> Replace `YOUR_LOCAL_IP` with your machine's local IP (e.g. `192.168.1.10`) so the Android emulator/device can reach the backend.

---

## Running Locally (macOS)

### 1. Backend
```bash
cd backend
npm install
npm run dev
```
Server runs on `http://localhost:4000`.

### 2. Web
```bash
cd web
npm install
npm run dev
```
Opens at `http://localhost:5173`.

### 3. Mobile
```bash
cd mobile
npm install
npx expo start
```
Scan the QR code with the **Expo Go** app on your Android device, or press `a` to open in an Android emulator.

---

## Building an Android APK

### Using EAS Build (recommended)

```bash
cd mobile
npm install -g eas-cli
eas login          # log in with your Expo account
eas build:configure
eas build -p android --profile preview
```

This produces an `.apk` download link. Use `--profile production` for an AAB for the Play Store.

### Local APK build (requires Android Studio)

```bash
cd mobile
npx expo run:android
```

---

## Deployment

### Backend (Railway / Render / Fly.io)

1. Push the `backend/` folder to a Git repository.
2. Create a new service on [Railway](https://railway.app) or [Render](https://render.com).
3. Set the environment variables from `backend/.env`.
4. The service auto-deploys on push.

### Web (Vercel / Netlify)

```bash
cd web
npm run build
# dist/ folder is ready to deploy
```

On Vercel: import the `web/` folder, set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_API_URL` in project settings.

### Mobile (Expo / Play Store)

After EAS build, distribute the APK directly or submit to the Play Store:
```bash
eas submit -p android
```

---

## Key Features

- Upload Excel/CSV with Name, Phone, Remarks columns
- Preview before import
- Android calling workflow with native dialer
- Call outcome + remarks after each call
- Recall scheduling (30 min / 2 hrs / Tomorrow / Custom)
- Multi-attempt history per contact (never overwrites)
- Download Excel with dynamic Remarks2, Remarks3… columns
- Real-time sync between web and Android via Supabase
- Private campaigns per user (Row Level Security)
