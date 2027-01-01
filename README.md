# Veloce

**Voice-first companion for delivery and bike-taxi riders** · 10 Indian languages · Offline-ready PWA  
Built by **Team BOL NA BHAI**.

<p align="center">
  <img src="docs/screenshots/home-dashboard.png" alt="Veloce Home Dashboard" width="280" />
</p>

## Features

### 1. Order screenshots → Delivery list
Upload order screenshots from any delivery app. Veloce reads the customer details on-device and adds them straight into your sorted pending delivery list.

| Sample order 1 | Sample order 2 | Delivery list |
| :---: | :---: | :---: |
| <img src="docs/screenshots/sample-order-1.png" alt="Sample order screenshot 1" width="220" /> | <img src="docs/screenshots/sample-order-2.png" alt="Sample order screenshot 2" width="220" /> | <img src="docs/screenshots/deliveries-list.png" alt="Customers extracted into delivery list" width="220" /> |

### 2. Route map & turn-by-turn voice guidance
Set a destination or open pending deliveries to view the road route, distance, time, and eyes-free voice navigation — with one tap to open in Google Maps.

| Ride mode & voice nav | Pending deliveries map |
| :---: | :---: |
| <img src="docs/screenshots/route-map-nav.png" alt="Ride mode route map and voice navigation" width="260" /> | <img src="docs/screenshots/pending-deliveries-map.png" alt="Pending deliveries route map" width="260" /> |

### 3. Voice & quick earnings tracking
Say or enter the amount earned after a delivery. Today's net earnings and completed trip counts update immediately on the home dashboard.

| Enter or say earnings | Updated home dashboard |
| :---: | :---: |
| <img src="docs/screenshots/earnings-entry.png" alt="Enter or say earnings amount" width="260" /> | <img src="docs/screenshots/earnings-updated.png" alt="Updated net earnings on home dashboard" width="260" /> |

### 4. Chai Point rider community
Share road alerts, tips, and shift moods across 10 languages (with automatic translation and anonymous posting) and listen to City Radio voice notes.

| Rider feed & mood glass | Shared road alert |
| :---: | :---: |
| <img src="docs/screenshots/chai-point-feed.png" alt="Chai Point feed and mood glass" width="260" /> | <img src="docs/screenshots/chai-point-post.png" alt="Chai Point road alert posted" width="260" /> |

### 5. Income receipt
Generate and share a 7-day or 30-day income statement showing trips, earned, spent, and net profit per day.

| 7-day statement | 30-day statement |
| :---: | :---: |
| <img src="docs/screenshots/income-receipt-7d.png" alt="7-day income receipt" width="260" /> | <img src="docs/screenshots/income-receipt-30d.png" alt="30-day income receipt" width="260" /> |

### 6. Nearby places & emergency help
Ask by voice for a nearby hospital or petrol pump. Results show on the map with distance and directions, plus one-tap **108 Ambulance** and **112 Emergency** buttons for hospitals.

| Nearby hospitals (108 / 112) | Nearby petrol pumps |
| :---: | :---: |
| <img src="docs/screenshots/nearby-hospital.png" alt="Nearby hospitals with emergency buttons" width="260" /> | <img src="docs/screenshots/nearby-fuel.png" alt="Nearby petrol pumps on map" width="260" /> |

### 7. Past deliveries & income statistics
Review every completed trip filtered by 7 days, 30 days, or all time, and inspect daily, weekly, and monthly revenue broken down by platform and net profit after fuel.

| Past deliveries | Income chart | Platform breakdown |
| :---: | :---: | :---: |
| <img src="docs/screenshots/past-deliveries.png" alt="Past deliveries list" width="220" /> | <img src="docs/screenshots/income-stats-chart.png" alt="Income statistics chart" width="220" /> | <img src="docs/screenshots/income-stats-breakdown.png" alt="Income breakdown by platform" width="220" /> |

## Run locally

```sh
npm install
npm start            # http://localhost:3000
npm test             # node --test
```

Or with Docker:

```sh
docker compose up --build
curl http://localhost:3000/api/health   # {"ok":true,"db":"sqlite"}
```

## Configuration

Copy `.env.example` to `.env`. All values are optional:

| Variable | Purpose |
| --- | --- |
| `ELEVENLABS_API_KEY` | ElevenLabs TTS & voice agent |
| `SARVAM_API_KEY` | Sarvam speech & `/api/ask` |
| `GOOGLE_MAPS_BROWSER_KEY` | Google Maps JavaScript API in the browser |
| `GOOGLE_ROUTES_KEY` | Server-side Routes, Places & Geocoding proxy |
| `SMS_API_KEY` | Fast2SMS OTP & SOS alerts (demo OTP if unset) |
| `DATABASE_URL` | Postgres (Supabase); defaults to SQLite in `DATA_DIR` |
| `ADMIN_TOKEN` | Protects `/admin` (404 if unset) |
| `DATA_DIR` | SQLite folder (default `./data`) |
| `OTP_SECRET` | Secret for hashing OTP codes |

Never commit `.env` or `data/`.

## Deploy (Supabase + Render)

1. **Database (Supabase):** Copy the **Transaction pooler** connection string (port `6543`) as `DATABASE_URL`. Tables are created automatically on first start.
2. **Web service (Render):** Connect this repo using the **Docker** runtime with health check path `/api/health`.
3. **Environment variables:** Add `DATABASE_URL`, `ADMIN_TOKEN`, and any optional API keys above.
4. **Verify:** Open `https://<service>.onrender.com/api/health` → `{"ok":true,"db":"postgres"}`.
