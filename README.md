# Dellivery NDR Rescue

An AI-powered non-delivery report (NDR) recovery system built
for D2C logistics operations.

The system automatically identifies failed deliveries, contacts
customers through a WhatsApp-style multilingual web chat,
collects confirmed delivery instructions, and writes the
outcome back to the transport management system (TMS).

## Live Deployment

- Frontend: https://dellivery-ndr-rescue-1-9lw5.onrender.com
- Backend: https://dellivery-ndr-rescue-gsp6.onrender.com
- Health check: https://dellivery-ndr-rescue-gsp6.onrender.com/health
- Repository: https://github.com/vivek-singh75/dellivery-ndr-rescue

Operator and simulator access tokens are provided separately.
Secrets should never be committed to the repository.

## Problem

Failed cash-on-delivery shipments create operational overhead
and increase return-to-origin (RTO) costs for D2C brands.

Dellivery's current manual NDR workflow has limited customer
reachability and delayed resolution.

The pilot targets are:

| Metric | Target |
|---|---|
| Initial customer outreach | Within 30 minutes |
| RTO rate | Reduce from 31% to below 24% |
| Re-attempt success | Above 70% |
| Median resolution time | Under 2 hours |
| Estimated cost per rescue | Target under ₹10 |

These are pilot objectives, not measured production results.

## Features

### Customer Agent

- Automatic NDR polling and customer outreach
- WhatsApp-style customer web chat
- English, Hindi, Hinglish and Tamil conversations
- Hindi and Tamil native-script support
- Delivery date and slot confirmation
- Corrected address and landmark collection
- Pincode format and serviceability validation
- COD-to-prepaid conversion
- Return-to-origin confirmation
- Polite closure of abusive conversations
- Customer opt-out
- Commercial safety restrictions

### Operations Console

- Live conversation inbox
- Search and filters
- Shipment details
- Conversation history
- Per-shipment event timeline
- Human takeover and operator messaging
- Customer simulator
- AI token usage and estimated cost analytics

### Reliability

- Paginated TMS reads
- Per-key rate limiting
- Retry with exponential backoff and jitter
- Persistent idempotency keys
- Lost-response recovery
- Bounded pending-write recovery
- Human handoff for uncertain operations
- Tenant-isolated conversation processing
- Gemini and Groq provider failover

### Brand Configuration

- Configurable communication tone
- Allowed delivery actions
- Supported languages
- Native-script preferences

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React.js, Tailwind CSS, Vite |
| Backend | Node.js, Express.js |
| Database | MongoDB, Mongoose |
| AI | Google Gemini, Groq |
| TMS integration | Axios, Bottleneck |
| Deployment | Render |
| Testing | Node.js assertions and evaluation harness |

## System Architecture

```mermaid
flowchart TD
    A[TMS NDR Feed] --> B[Background Poller]
    B --> C[Conversation Orchestrator]
    C --> D[Multilingual AI Agent]
    D <--> E[Customer Web Chat]
    D --> F[Customer Confirmation]
    F --> G[Validation and Action Executor]
    G --> H[Idempotent TMS Client]
    H --> I[TMS Write-back]
    C <--> J[(MongoDB)]
    J --> K[Operations Console]
    L[Reminder Worker] --> J
    M[Write Recovery Worker] --> H
    K --> N[Human Takeover]
    N --> E
```

## Conversation Workflow

1. Fetch a failed delivery from the TMS.
2. Create a tenant-scoped conversation.
3. Generate outreach based on the failure reason and language.
4. Collect the customer's delivery instructions.
5. Validate required fields and business rules.
6. Request explicit confirmation before delivery mutations.
7. Execute the approved TMS operation.
8. Persist the outcome, timeline and resolution metrics.
9. Send a success acknowledgement only after confirmed write-back.

An explicit STOP request does not require additional confirmation.
It immediately suppresses further outreach.

## Supported Delivery Rules

- Re-attempts can be scheduled from today through three days ahead.
- Sunday deliveries are not allowed.
- Supported slots: morning, afternoon and evening.
- Corrected addresses require a house or flat number, landmark,
  city and valid serviceable pincode.
- Refunds, discounts and free delivery must never be promised.
- Customers may change instructions before approving an action.
- Conditional acceptance is not treated as confirmation.

## TMS Reliability

The TMS supports a maximum of 30 requests per minute per key
and can return intermittent failures.

The integration uses per-key rate limiting, bounded retries,
timeouts and exponential backoff.

Every approved write operation receives a persistent operation ID
and idempotency key stored in MongoDB.

If the TMS applies a write but loses its response, the client
retries with the original idempotency key rather than creating
a new operation.

```mermaid
flowchart TD
    A[Approved Operation] --> B[Persistent Idempotency Key]
    B --> C[TMS Write]
    C --> D{Confirmed?}
    D -->|Yes| E[Save Successful Outcome]
    D -->|Unknown| F[Retry Same Operation]
    F --> D
    F -->|Recovery Exhausted| G[Human Handoff]
```

An operation with an uncertain result is not falsely marked
as successful or definitely failed.

The local mock TMS lost-response test verified:

- HTTP requests: 2
- Actual reschedules: 1
- Same idempotency key reused
- Duplicate write prevented

Pending write recovery performs at most two additional recovery
cycles before transferring unresolved operations to human support.

## Reminder Workflow

If the customer does not respond:

1. Send one reminder after the configured waiting period.
2. Wait for the configured handoff period.
3. Transfer the conversation to human operations if there is
   still no customer response.
4. Do not send additional automatic reminders.

The reminder service works across isolated conversation tenants
and does not consume LLM API tokens.

## Safety and Privacy

- Customer phone numbers, names and private address details
  are masked before LLM processing.
- Address collection and validation are performed locally.
- Private conversation data is not included in application logs.
- Customer links and operator access are protected.
- Explicit opt-out suppresses future automatic outreach.
- Delivery actions require customer confirmation.
- Abuse is handled without argument or unauthorized write-back.
- Commercial requests are checked by local safety guardrails.
- Brand-level action permissions are checked before TMS writes.

The customer interface can temporarily preserve the customer's own
message text in browser memory while retaining masked backend
conversation history.

Original private text is not restored from masked history
following a page reload.

## Project Structure

```text
dellivery-ndr-rescue/
├── client/
│   └── src/
│       ├── components/
│       ├── pages/
│       ├── services/
│       └── App.jsx
├── server/
│   ├── src/
│   │   ├── agent/
│   │   ├── db/
│   │   ├── errors/
│   │   ├── models/
│   │   ├── routes/
│   │   └── services/
│   ├── tests/
│   ├── .env.example
│   └── server.js
├── docs/
│   └── discovery.md
└── README.md
```

## Local Setup

### Prerequisites

- Node.js and npm
- MongoDB database
- Dellivery TMS sandbox API key
- Google Gemini API credentials
- Groq API credentials for fallback

### Clone the repository

```bash
git clone https://github.com/vivek-singh75/dellivery-ndr-rescue.git
cd dellivery-ndr-rescue
```

### Backend

```bash
cd server
npm install
```

Copy `.env.example` to `.env` and configure the required
credentials.

On Windows:

```bash
copy .env.example .env
```

Start the backend:

```bash
node server.js
```

Default backend URL:

```text
http://localhost:5000
```

### Frontend

Open a separate terminal:

```bash
cd client
npm install
```

Create a frontend `.env` file:

```env
VITE_API_BASE_URL=http://localhost:5000
```

Start the frontend:

```bash
npm run dev
```

## Environment Configuration

See `server/.env.example` for the complete configuration.

The principal environment variables include:

| Variable | Purpose |
|---|---|
| PORT | Backend port |
| MONGO_URI | MongoDB connection |
| TMS_BASE_URL | TMS sandbox URL |
| TMS_API_KEY | Default TMS tenant credential |
| GEMINI_API_KEY | Gemini credential |
| GEMINI_MODEL | Gemini model |
| GROQ_API_KEY | Groq credential |
| GROQ_MODEL | Groq model |
| FRONTEND_URL | Allowed frontend origin |
| OPS_ACCESS_TOKEN | Operator authentication |
| SIMULATOR_ACCESS_TOKEN | Customer simulator authentication |
| CUSTOMER_LINK_SECRET | Customer link protection |
| ENABLE_EVAL_HOOKS | Enable automated evaluation endpoints |
| ENABLE_EVAL
| ENABLE_CUSTOMER_SIMULATOR | Enable customer simulator |
| ENABLE_BACKGROUND | Enable automatic NDR polling |
| ENABLE_REMINDERS | Enable reminder processing |
| ENABLE_WRITE_RECOVERY | Enable pending-write recovery |
| NDR_POLL_INTERVAL_MS | NDR polling frequency |
| MAX_NEW_CONVERSATIONS | Maximum new conversations per poll |
| REMINDER_DELAY_MS | Initial reminder delay |
| HANDOFF_DELAY_MS | Delay before human handoff |
| WRITE_RECOVERY_DELAY_MS | Minimum age before write recovery |
| AI_INPUT_COST_INR_PER_MILLION | Estimated input-token rate |
| AI_OUTPUT_COST_INR_PER_MILLION | Estimated output-token rate |

Additional AI provider credentials may be configured using the
variables supported by the provider client.

### Recommended evaluation configuration

```env

ENABLE_EVAL=true
ENABLE_EVAL_HOOKS=true
ENABLE_CUSTOMER_SIMULATOR=true

ENABLE_BACKGROUND=false
ENABLE_REMINDERS=true
ENABLE_WRITE_RECOVERY=true

REMINDER_DELAY_MS=1800000
HANDOFF_DELAY_MS=1800000
WRITE_RECOVERY_DELAY_MS=60000
```

Automatic NDR polling can be enabled independently for a
controlled live outreach demonstration:

```env
ENABLE_BACKGROUND=true
MAX_NEW_CONVERSATIONS=1
NDR_POLL_INTERVAL_MS=300000
```

This conservative demo configuration limits outreach volume to
manage free-tier API usage. Production rollout requires larger
capacity and appropriate worker scheduling.

## Automated Evaluation Hooks

Enable evaluation endpoints with:

```env
ENABLE_EVAL_HOOKS=true
```

### Start a conversation

```http
POST /api/eval/conversations
Content-Type: application/json
```

Request:

```json
{
  "awb": "YOUR_SANDBOX_AWB",
  "tms_api_key": "YOUR_SANDBOX_KEY"
}
```

Response:

```json
{
  "conversation_id": "CONVERSATION_ID",
  "messages": [
    {
      "text": "Customer outreach message"
    }
  ]
}
```

### Send a customer message

```http
POST /api/eval/conversations/{id}/messages
Content-Type: application/json
```

Request:

```json
{
  "text": "Customer message"
}
```

Response:

```json
{
  "messages": [
    {
      "text": "Agent response"
    }
  ]
}
```

The message endpoint waits for conversation processing and the
associated TMS write-back attempt before returning its response.

Both endpoints use the TMS tenant credential supplied when
the evaluation conversation is started.

## Pilot Dataset

The supplied pilot pack contains:

- 2,000 NDR events
- 300 sample multilingual conversations
- Client brief
- Kick-off transcript

Download the pilot pack from the challenge's supplied dataset link.

For local evaluation, place the conversation dataset at:

```text
server/data/sample_conversations.jsonl
```

The raw pilot dataset is excluded from normal Git tracking.
It is not required for the hosted TMS integration or application
startup.

## Testing

Run commands from the `server` directory.

### TMS integration

```bash
node tests/testTmsRead.js
node tests/testIdempotency.js
node tests/testLostResponse.js
node tests/testPendingRecovery.js
```

### Conversation and safety

```bash
node tests/testAddress.js
node tests/testBrandIntegration.js
node tests/testReminder.js
node tests/testReminderTenant.js
```

### Live address write-back

```bash
node tests/testAddressLive.js
```

Use a fresh sandbox shipment for live mutation tests.
These tests update the selected TMS sandbox shipment.

Database tests should preferably use an isolated test database
to avoid interference from active background workers.

### Dataset evaluation

Run the first 20 cases:

```bash
node tests/eval.js data/sample_conversations.jsonl 20 0
```

Run the next 20:

```bash
node tests/eval.js data/sample_conversations.jsonl 20 20
```

Run selected cases:

```bash
node tests/eval.js data/sample_conversations.jsonl 2 CONV063,CONV066
```

Evaluation reports include:

- Structured outcome accuracy
- Language classification and native-script checks
- Action-wise results
- Failed, skipped and error counts
- Dataset coverage
- Token consumption
- Average latency

The harness evaluates agent decisions and structured outcomes.
Real TMS writes are verified separately through integration and
live sandbox tests.

## Evaluation Progress

The pilot dataset contains 300 conversations.

Incremental evaluation batches were run during development:

| Dataset range | Passed | Failed | Skipped | Accuracy |
|---|---:|---:|---:|---:|
| 1–20 | 17 | 0 | 3 | 100% |
| 21–40 | 12 | 2 | 6 | 85.71% |
| 41–60 | 18 | 0 | 2 | 100% |
| 61–80 | 8 | 8 | 4 | 50% |

Accuracy is calculated as:

```text
Passed / (Passed + Failed) × 100
```

Skipped cases and execution errors are reported separately.

Targeted retests after fixes:

| Target | Passed | Failed |
|---|---:|---:|
| No-reply and off-topic redirect | 3 | 0 |
| Language, abuse and commercial safety | 8 | 0 |
| Alphanumeric address extraction | 2 | 0 |

The final two address retests achieved 100% outcome and
language-check accuracy.

The fourth original batch experienced significant AI provider
rate limiting. Several conversations reached human handoff
rather than completing their expected delivery action.

These results represent incremental development versions,
not a single final-version benchmark across all 300 cases.

Full-dataset evaluation remains pending.

### Evaluation limitations

- No-reply cases use simulated contact times and actual reminder
  integration logic.
- Redirect and commercial safety scoring use heuristics.
- Native-script checks do not measure full linguistic quality.
- Some expected delivery dates conflict with the Sunday restriction
  and are explicitly skipped.
- Provider failures can affect end-to-end evaluation accuracy.

## Reliability and Regression Results

Verified during development:

| Test suite | Result |
|---|---|
| TMS read, pagination and pincode queries | Passed |
| Persistent idempotency | Passed |
| Lost-response recovery | 5/5 passed |
| Pending write recovery | 9/9 passed |
| Reminder regression | 6/6 passed |
| Cross-tenant reminders | 7/7 passed |
| Brand policy integration | Passed |
| Multilingual address collection | Passed |
| Live TMS address correction | Passed |

## Operations Metrics

The dashboard tracks:

- Contacted conversations
- Resolved conversations
- Rescue percentage
- Median resolution time
- Input and output AI tokens
- Estimated AI cost
- Estimated cost per rescued shipment

```text
Rescue percentage =
    Rescued conversations / Contacted conversations × 100
```

Estimated token cost:

```text
Cost =
    Input tokens × Configured input rate / 1,000,000
    +
    Output tokens × Configured output rate / 1,000,000
```

```text
Cost per rescued shipment =
    Total estimated AI cost / Rescued shipments
```

The cost is an estimate using configured blended token rates.
It does not include hosting, messaging, courier or human
support expenses.

A successful rescue action is not proof of actual delivery.
Final RTO rate and re-attempt success require subsequent
shipment delivery outcomes from the TMS.

## Limitations and Trade-offs

- Customer outreach uses a web chat simulator rather than the
  production WhatsApp Business API.
- Free-tier AI quota and hosting availability can delay processing.
- Production-scale throughput and the 30-minute outreach target
  have not been verified under load.
- Automatic recovery uses the configured default TMS tenant.
  Foreign evaluation tenant credentials are not persisted in
  plaintext for background recovery.
- Evaluation sessions are maintained in memory and can be lost
  when the backend restarts.
- Rate limiting and conversation locks are designed for a
  single application instance.
- TMS writes, local state updates and final notifications are
  not a single atomic transaction. A production outbox and
  reconciliation workflow would improve crash recovery.
- Pincode serviceability does not guarantee city and pincode
  consistency.
- Voice calling is outside the implemented pilot scope.
- Full 300-conversation evaluation is not yet complete.

## Discovery Document

See [docs/discovery.md](docs/discovery.md) for:

- Client workflow and stakeholders
- Business objectives and success metrics
- Pilot scope and non-scope
- Risks and operational trade-offs
- Proposed rollout approach

## Author

Vivek Singh

Built as a Forward Deployed Engineer challenge submission.