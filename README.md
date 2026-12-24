# Dellivery NDR Rescue

An AI-powered delivery failure recovery system that helps
D2C brands reduce return-to-origin shipments through
multilingual customer conversations.

## Features

- Automatic NDR polling
- WhatsApp-style customer web chat
- English, Hindi, Hinglish and Tamil support
- Delivery rescheduling
- Address correction and pincode validation
- COD to prepaid conversion
- RTO confirmation
- Customer opt-out
- Automatic reminder and human handoff
- Operations dashboard and shipment timeline
- API retries and provider failover
- Persistent idempotent TMS write-backs
- PII masking
- Conversation evaluation harness

## Tech Stack

- Frontend: React.js, Tailwind CSS
- Backend: Node.js, Express.js
- Database: MongoDB
- AI: Google Gemini, Groq
- Integration: Dellivery TMS Sandbox API

## Architecture

TMS NDR Feed
    → Background Poller
    → Conversation Orchestrator
    → AI Agent
    → Customer Web Chat
    → Customer Confirmation
    → Safe Action Executor
    → TMS Write-back
    → Operations Dashboard

## Local Setup

### Backend

cd server
npm install
node server.js

### Frontend

cd client
npm install
npm run dev

## Environment Variables

Copy server/.env.example to server/.env.

Configure MongoDB, TMS credentials, AI provider
credentials and access tokens.


## Automated Evaluation Hooks

POST /api/eval/conversations

Request:
{
    "awb": "YOUR_SANDBOX_AWB",
    "tms_api_key": "YOUR_SANDBOX_KEY"
}

Response:
{
    "conversation_id": "...",
    "messages": [{ "text": "..." }]
}

POST /api/eval/conversations/:id/messages

Request:
{
    "text": "Customer message"
}

Enable these routes using ENABLE_EVAL_HOOKS=true.

## Testing

Run from the server folder:

node eval.js data/sample_conversations.jsonl 10

node testAddress.js

node testReminder.js

## Initial Evaluation Results

- Dataset size: 300 conversations
- Initial batch: 10 conversations
- Passed: 9
- Failed: 0
- Skipped: 1
- Evaluated outcome accuracy: 100%
- Tokens consumed: 22,759
- Average conversation latency: 8,805 ms

The skipped no-reply case is tested separately through
the reminder and human handoff integration test.

Full-dataset evaluation remains pending.

## Safety and Reliability

- Customer PII is masked before AI processing.
- Address extraction is performed locally.
- TMS actions require customer confirmation.
- Persistent idempotency keys protect write-backs.
- Explicit opt-out suppresses subsequent outreach.
- AI failures trigger bounded retries and fallback.

## Limitations

- Customer communication uses a web chat simulator,
  not the production WhatsApp Business API.
- Full production-scale performance is unverified.
- Pincode serviceability does not guarantee city
  and pincode consistency.

## Discovery

See docs/discovery.md for client requirements,
pilot scope, success metrics and risks.

## Author

Vivek Singh
