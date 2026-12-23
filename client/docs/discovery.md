# Dellivery NDR Rescue Pilot — Discovery Note

**Owner:** Vivek Singh (Forward Deployed Engineer, 5-Day Pilot)  
**Stakeholders:** Ritu Malhotra (Head of Last-Mile Ops), Fatima (NDR Desk Lead), Karan (TMS Engineer)  
**Date:** December 2026

## 1. Users & Problem Statement
Dellivery ships for ~2,000 D2C brands; ~18% of COD orders hit an NDR on first attempt. Today, a 40-person NDR desk in Gurugram works off spreadsheets, reaches ~35% of customers (often after RTO is already triggered), and faces ₹150–₹200 two-way freight loss per RTO.

- **End customers:** Need fast, multilingual chat resolution (English, Hinglish, Hindi script, Tamil script) without spam.
- **NDR desk agents:** Need live conversation visibility, filters, timeline audit trails, and seamless human takeover.
- **Ops leadership:** Need rescue rates, turnaround time, and unit economics (₹ cost per rescued shipment).

## 2. Current Process vs. Target Pilot Flow
- **As-Is:** NDR occurs → spreadsheet export → manual calling → delayed/missed contact → high RTO, duplicate courier runs, or unauthorized discount promises.
- **To-Be:** Poll TMS (`GET /v1/ndr`, 50/page, shared 30 RPM limiter) + webhook backup → mask PII before prompts/logs → run multilingual agent with read-back confirmation → validate pincode & IST non-Sunday dates → idempotent TMS write-back (`Idempotency-Key`) → Ops Console + single reminder then takeover.

## 3. Success Metrics (4-Week Pilot & Guardrails)
- **RTO rate:** 31% → **< 24%**
- **Re-attempt success:** **> 70%**
- **Median time to resolve:** **< 2 hours**
- **First-contact SLA:** **< 30 minutes** post-NDR
- **AI unit cost:** **≤ ₹10 per rescued shipment** (tracked via token/cost ledger)

## 4. Scope & Non-Scope
- **In-Scope:**
  - Resilient TMS client (30 RPM limit, `Retry-After`, 5xx backoff, pagination, `Idempotency-Key` writes).
  - Conversation agent for `CUSTOMER_NOT_REACHABLE`, `ADDRESS_ISSUE`, prepaid switch, and RTO/refusal handling with confirmation.
  - Deterministic `STOP` opt-out (`POST /v1/shipments/{awb}/opt-out`), 1 reminder → ops takeover, polite abuse close.
  - Ops Console (filters, chat view, takeover, metrics, per-AWB timeline) + `/api/eval/*` hooks + 300-convo eval harness.
  - Pre-write pincode check (`GET /v1/pincodes/{pincode}`) and per-brand config (tone, allowed actions, languages).
- **Non-Scope:**
  - Full production WhatsApp Business API billing/approval (web chat simulator for pilot).
  - Discounts, promo codes, refunds, free delivery, or SKU/item edits.
  - Fraud investigation on "never ordered" claims (confirm politely and mark RTO).
  - Payment gateway settlement (TMS dispatches payment link).

## 5. Key Risks & Mitigations
- **Duplicate reschedules on lost TMS responses:** Deterministic `Idempotency-Key` header + DB-backed deduplication before/after retries.
- **TMS flakiness & 429s:** Per-key 30 RPM queue, `Retry-After` handling, jittered exponential backoff; poll alongside webhooks.
- **PII exposure in LLMs/logs:** Strip/mask phone numbers, customer names, and street lines prior to LLM calls and logging.
- **Invalid slots/pincodes:** Enforce `Asia/Kolkata` date math (today to +3 days, no Sundays) and verify pincode serviceability before write-back.
- **Policy/safety breaches:** Hard guardrails blocking refunds/discounts; immediate `STOP` opt-out; polite close on abuse.
