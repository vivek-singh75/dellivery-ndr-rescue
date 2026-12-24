# Dellivery NDR Rescue — Discovery Note

## 1. Problem Statement

Approximately 18% of cash-on-delivery shipments fail on
their first delivery attempt.

Dellivery's 40-person NDR operations team currently
contacts customers manually using spreadsheets and
phone calls. The team reaches approximately 35% of
customers, often after shipments are marked for return.

Every return-to-origin (RTO) costs the brand ₹150–₹200
in two-way freight.

The pilot aims to automate customer outreach and
resolve recoverable delivery failures.

## 2. Users and Stakeholders

- Customers: Correct delivery details, reschedule,
  switch to prepaid or refuse delivery.
- NDR Operations Team: Monitor conversations,
  handle escalations and take over from the AI.
- Operations Head: Track rescue performance,
  resolution time and operational cost.
- TMS Team: Ensure reliable and duplicate-free
  shipment updates.

## 3. Proposed Workflow

1. Receive NDR events through TMS polling.
2. Identify the delivery failure reason and language.
3. Automatically initiate a customer conversation.
4. Collect and validate the required information.
5. Obtain explicit customer confirmation.
6. Execute an idempotent TMS write-back.
7. Record the shipment timeline and update the
   operations dashboard.
8. Send one reminder for unanswered conversations.
9. Escalate to human operators if no response arrives.

## 4. Success Metrics

| Metric | Baseline | Pilot Target |
|---|---|---|
| RTO rate | 31% | Below 24% |
| Re-attempt success | Not provided | Above 70% |
| Median resolution time | Not provided | Under 2 hours |
| First customer outreach | Manual | Within 30 minutes |
| Cost per rescued shipment | Not provided | ₹10 or less |

A successfully scheduled re-attempt is a rescue
candidate, not proof of successful delivery.
Actual delivery success must be measured separately
using subsequent TMS shipment outcomes.

## 5. Scope

- TMS integration with retries, pagination,
  rate limiting and idempotency.
- WhatsApp-style customer web chat.
- English, Hindi, Hinglish and Tamil conversations.
- Re-attempt scheduling.
- Address and pincode validation.
- Prepaid conversion and RTO confirmation.
- Customer opt-out.
- Single reminder and human handoff.
- Operations dashboard and shipment timeline.

## 6. Non-Scope

- Real WhatsApp Business production integration.
- Refund processing and discount authorization.
- Payment collection inside the application.
- Courier route optimization.
- Full production-scale rollout.

## 7. Risks and Mitigation

| Risk | Mitigation |
|---|---|
| TMS outages | Retry with backoff |
| Duplicate shipment updates | Persistent idempotency keys |
| LLM hallucinations | Structured outputs and validation |
| Incorrect rescheduling | Explicit customer confirmation |
| Customer PII exposure | Local address extraction and masking |
| Abusive customers | Polite closure |
| AI provider failures | Backup credentials and provider failover |
| Free-tier limits | Controlled pilot volume |
| Unanswered conversations | One reminder, then human handoff |

Pincode serviceability does not guarantee city-pincode
consistency. Production rollout requires stronger
address verification.

## 8. Pilot Rollout

Start with a limited shipment batch and monitor
outreach latency, customer responses, write-back
success, duplicate operations, escalation rates,
delivery outcomes and cost.

Increase volume only after verifying safety,
reliability and operational performance.