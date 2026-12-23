# Dellivery NDR Rescue — React frontend

React 19 + Vite + Tailwind CSS 4 + React Router + Lucide icons.

## Run locally
From the project root, place this `client` directory alongside your existing `server` directory.

```bash
cd client
npm install
npm run dev
```

Open http://localhost:5173. Default mode is a demo with fictional sample shipments and persistent browser state.

## Screens
- `/#/`: Operations inbox — search, status/reason/brand filters, conversation details, timeline, takeover/return to AI, operator replies, refresh and auto-refresh.
- `/#/analytics`: Pilot metric summary, failure reasons and outcomes.
- `/#/chat/DLV100248`: Customer chat preview. A customer can send messages; STOP records a demo-only opt-out and disables sending. Opening the same conversation in the inbox displays the messages. Demo AI does not generate actual replies or write to TMS.

Demo data is stored in browser localStorage under `dellivery-demo-v1`. Remove this key to reset the samples. Do not put real customer data in demo storage.

## File structure
```
src/
  App.jsx                 # routes, inbox, analytics, customer channel
  index.css               # Tailwind and UI styling
  main.jsx                # React entry point
  components/Shared.jsx   # chat, timeline, avatars and statuses
  services/api.js         # all backend requests and demo functions
  services/demoData.js    # fictional data
```

## Backend integration (not yet connected)

Copy `.env.example` to `.env`, set `VITE_API_MODE=live` and set the backend URL. Restart Vite. The following paths are a **proposed frontend API contract**; implement or adapt them to your existing Express controllers. Do not change the mandatory challenge evaluation routes.

| Method | Path | Body | Response |
|---|---|---|---|
| GET | /api/ops/conversations | — | array of conversations, or {conversations: array} |
| POST | /api/ops/conversations/:id/takeover | {owner: "human" or "ai"} | updated conversation |
| POST | /api/ops/conversations/:id/messages | {text} | updated conversation |
| GET | /api/customer/conversations/:id | — | customer-safe conversation |
| POST | /api/customer/conversations/:id/messages | {text} | updated customer-safe conversation, after processing |

Each ops conversation should provide:
```json
{
  "id": "conversation-id",
  "awb": "DLV100248",
  "brand": "Wakefit",
  "reasonCode": "CUSTOMER_NOT_REACHABLE",
  "language": "Hinglish",
  "status": "ACTIVE",
  "customer": "K. Sharma",
  "amount": 399,
  "paymentMode": "COD",
  "attempt": 2,
  "contacted": true,
  "createdAt": "2026-12-23T04:00:00Z",
  "updatedAt": "2026-12-23T04:03:00Z",
  "resolvedAt": null,
  "owner": "ai",
  "messages": [
    {"id":"m1","role":"agent","text":"When can you receive your parcel?","createdAt":"2026-12-23T04:00:00Z"}
  ],
  "timeline": [
    {"id":"e1","type":"NDR received","text":"Customer unreachable","createdAt":"2026-12-23T04:00:00Z"}
  ]
}
```
Statuses: ACTIVE, COLLECTING_DETAILS, AWAITING_CONFIRMATION, EXECUTING, RESOLVED (successful rescue action), HUMAN_HANDOFF, RTO (confirmed RTO), OPTED_OUT, CLOSED. Normalize your backend statuses to these values. Message roles: agent, customer, operator, system.

Use secure authenticated ops sessions; customer access needs a verified session or scoped expiring link token. Authorize every read and mutation at the backend. The customer response must omit private ops fields (timeline etc.). Enforce STOP, closed-state restrictions, human ownership and TMS writes in the backend, not just the UI. No API keys go in the React environment or source. Configure Express CORS for the frontend origin with credentials; authorize customer and operator access separately. The frontend uses cookie credentials. The customer preview link is intended for demo or authorized test usage only.

Metrics are derived from returned conversations, not verified TMS delivery outcomes. For full pilot reporting implement aggregate queries, delivery-success tracking, RTO baseline and cost-per-rescue on the backend. The UI polls every 10 seconds rather than using sockets.

## Required evaluation hooks (backend only)
Keep these routes exactly as specified in the brief:
- POST /api/eval/conversations — {awb, tms_api_key}
- POST /api/eval/conversations/:id/messages — {text}

The frontend deliberately does not use these privileged evaluator endpoints or expose TMS credentials.

## Production build
```bash
npm run build
npm run preview
```
Deploy the generated dist/ folder to Firebase Hosting or another static host. Hash routing avoids SPA rewrite requirements.
