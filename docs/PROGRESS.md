# Progress

Source of truth: the UAE Enterprise Real Estate CRM blueprint (PDF) and `C:\Users\97154\.claude\plans\read-complete-pdf-start-refactored-graham.md`.

Legend: **Real** = implemented and tested. **Mock** = interface plus a stand-in implementation. **Deferred** = not started.

## Phase 1 - Foundation: DONE

| Area | Status | Notes |
|---|---|---|
| Monorepo, TS, CI workflow | Real | `.github/workflows/ci.yml` (not yet run on a remote) |
| Docker Compose: MySQL 8.4, Redis 7 | Real | Ports 3307 / 6380 to avoid clashing with XAMPP and local Redis |
| Docker Compose: MinIO | Deferred | Image could not be pulled (Docker Hub and quay.io both refused). Opt-in profile `storage`; dev will use a local-filesystem driver until phase 3 |
| Migrations 001-007, 041-043 | Real | Reproducible from zero (the test run rebuilds the schema every time). Blueprint numbering kept, so 008-040 slot in later |
| Tenancy (tenants, settings, jurisdiction, data region) | Real | `jurisdiction` and `data_region` are first-class columns |
| Plans, entitlements, quotas, usage meters | Real (schema, quota enforcement on users) | Metering and billing are deferred |
| Identity: users, profiles, sessions | Real | Opaque session secret (sha256 stored), 8h sliding expiry, lockout after 5 failures |
| MFA: TOTP, recovery codes, replay protection, step-up | Real | Secrets AES-256-GCM encrypted; privileged roles must enrol |
| RBAC: roles + scopes + explicit permissions | Real | Scopes tenant / business_unit / branch / project / portfolio / own_records, with anchors. Escalation guards on role assignment |
| Org structure, projects | Real | Business units, branches, teams, projects/portfolios |
| Audit log | Real | Append-only (DB triggers), hash-chained per tenant, verified by `verifyAuditChain` |
| Transactional outbox + dispatcher | Real | `FOR UPDATE SKIP LOCKED`, backoff, at-least-once; BullMQ publisher in `apps/worker` |
| Idempotency keys | Real | Replay, mismatch (422), in-progress (409), failure releases the key |
| API layer | Real | Correlation ids, Origin check (CSRF), per-IP and per-tenant rate limits, Zod validation, error mapping |
| Web UI | Real (minimal) | Login, MFA setup, dashboard, projects, organization, users, audit |
| OpenTelemetry | Partial | API spans helper exists (`withSpan`); no SDK/exporter registered yet |
| Kubernetes / Terraform / Helm | Deferred | Phase 8 |

### Known limitations (deliberate, tracked)
- Password reset, invitations by email, and user-facing session management pages are not built yet (API for sessions exists).
- Rate limiter falls back to per-process memory when Redis is unreachable.
- CSP allows `unsafe-inline` scripts for Next bootstrap; move to nonces before production.
- Field encryption uses a single env key; swap for KMS envelope encryption before production.
- `TRUST_PROXY=1` must be set behind a trusted proxy for correct client IPs.

### Verification
`npm run infra:up && npm run db:migrate && npm test` - 121 tests across isolation, auth, RBAC, audit, outbox, idempotency, contacts/consent, leads/routing, listing compliance, viewings/offers/deals/commissions, documents/e-sign, finance, sweeps, API and worker. `npm run test:isolation` is the release-blocking subset (repository, schema guard, DB-enforced referential integrity).

## Phase 2 - Brokerage core: DONE

| Area | Status | Notes |
|---|---|---|
| Contacts, organizations | Real | E.164 phone and email normalisation (UAE formats), duplicate detection that never leaks contacts the caller cannot see |
| Consent, suppression | Real | Purpose + channel specific; immutable `consent_events` (DB triggers) with text hash, source, IP; single `evaluateContactability` gate; lifting a suppression needs step-up + reason + audit |
| Leads, sources, pipeline, stage history | Real | Explicit `lead_stage_events`; loss reason required; re-opening is a manager action; repeat enquiries collapse into the open lead |
| Lead routing | Real | Priority rules with conditions, round-robin / least-loaded, capacity caps, fallback to unassigned; row-locked so concurrent inbound leads distribute evenly (units of work run at READ COMMITTED) |
| Scoped visibility | Real | Generic `scopeWhere` turns grants (tenant / branch / business unit / project / own records, with anchors) into query filters; agents also see contacts of leads routed to them |
| Inventory | Real | Developers, projects (ready / off-plan, registration + escrow ref), buildings, units, status state machine with row lock; non-available units are auto-unpublished |
| Regulatory rules as data | Real (content illustrative) | `jurisdictions` / `regulatory_rules` / versioned definitions for DUBAI_MAINLAND, ABU_DHABI_MAINLAND, ADGM. **The seeded requirements are illustrative defaults and MUST be reviewed by a UAE real-estate compliance specialist before customer use** |
| Listing publication gate | Real | `publishable = permit valid && brokerage licence valid && agent licence valid && required fields && media && off-plan registration/escrow`, evaluated by date so expiry blocks; API returns the exact issues (422) |
| Portal publication | Real (export mode) | Canonical listing -> Bayut-style XML and Property Finder-style JSON; **append-only snapshot per portal per publish/update/unpublish**; manual-upload feed. Field mappings are illustrative, not verified portal contracts. Live `api` mode intentionally fails with an explanation until an authorised partner integration exists |
| Compliance sweep | Real | `unpublishNonCompliant` takes down listings whose permit/licence lapsed (deadlines live in the DB, to be run by the scheduler in a later phase) |
| DB-enforced tenant integrity | Real | Composite FKs `(tenant_id, x_id)` on the new tables: the database rejects cross-tenant references even if application code had a bug |
| API + UI | Real | 53 API routes total; pages for leads (with detail/stage/activity), contacts, inventory, listings (check/publish) |

### Deferred from Phase 2 (tracked)
- Public lead-capture endpoint with API keys (domain `ingestLead` exists; needs `api_keys` + webhook auth from phase 4).
- `contact_relationships`, tags, amenities/unit types, floors, opportunities (deals arrive in phase 3), duplicate-merge tool, routing-rule UI, media upload (needs the storage driver).
- Scheduler process that runs `unpublishNonCompliant` and SLA timers.
- DLD/Trakheesi/ADREC verification is manual (a verifier marks permits/licences valid); no government API is integrated.

## Phase 3 - Transaction management: DONE (with mock providers)

| Area | Status | Notes |
|---|---|---|
| Viewings | Real | Booking row-locks the agent, so concurrent requests cannot double-book; past/unavailable-unit checks; check-in, complete (feedback), cancel (reason), no-show |
| Offers | Real | Alternating buyer/seller counters, **append-only revision history**, acceptance is a manager approval that rejects rival offers in the same transaction, expiry sweep |
| Reservations | Real | DB-enforced "one active reservation per unit" (generated-column unique index) plus row lock; reserving a unit unpublishes its listing; cancel/expire releases the unit |
| Deals | Real | Stages reserved, contract, signed, payment, registration, closed. Sequential only; **gates** (deposit, signature, every instalment settled, plus a pluggable `registerDealGate` hook for the compliance phase) return 422 with the exact reasons; backwards moves and manual overrides are manager-only with a reason and audit; `deal_stage_events` is append-only; one open deal per unit (DB-enforced) |
| Payment plans | Real | Instalments as milestones, validated against the deal amount |
| Closing | Real | One transaction: unit sold/rented, lead marked won, commission calculated, audited, event emitted. Cancelling a deal that has received money is refused until refunds exist |
| Commissions | Real | Plans with splits; integer-fils arithmetic with largest-remainder allocation (no fils lost); approval needs `commission.approve` **and** a fresh second factor; agents see only their own |
| Documents | Real | Immutable versions, content-addressed storage (`tenant/sha256`), magic-byte type allow-list (PDF/PNG/JPEG/DOCX/XLSX; HTML/SVG/executables rejected), 25 MB cap, malware-scanner hook (`REQUIRE_MALWARE_SCANNER=1` refuses uploads without one), access follows the linked entity's scope, hash re-verified on every download, hardened download headers (attachment, nosniff, sandbox CSP) |
| E-signature | Real flow, **mock provider** | `SignatureProvider` interface; envelope pins the document version + content hash; ordered signers; completion re-verifies the hash (tamper detection) and stores an evidence package; completes the `contract_signed` milestone; append-only events. The provider is a development mock: **no real e-sign vendor is integrated, and a UAE-qualified/trust-service signature level has not been implemented** |
| Payments | Real flow, **mock provider** | `PaymentProvider` interface; recorded payments (bank transfer/cheque/cash) and provider payment links; receipts; allocation to invoices under an invoice row lock; an amount that differs from the request is never auto-accepted; completes the deposit milestone when the payment covers it |
| Invoices | Real | Gap-free per-tenant numbering (atomic counter), VAT per line (**rate is an explicit input; 5% default must be confirmed by finance per supply type**), issued invoices frozen, void needs a reason and is refused once paid |
| Webhook pipeline | Real | Signature verified over the RAW body (constant-time HMAC) -> dedupe on provider event id -> raw event persisted -> acknowledged -> processed asynchronously by the worker via the outbox (`WEBHOOK_PROCESS_INLINE=1` for dev). Forged/tampered bodies are rejected and nothing is stored |
| Deadline sweeps | Real | `apps/scheduler` runs `runSweeps` per tenant: expire offers and reservations, unpublish listings whose permit/licence lapsed. Idempotent, isolated per tenant, audited as `system` |
| Reliability | Real | Units of work retry on MySQL deadlocks; lock order is invoice -> payment -> counters |
| API + UI | Real | 42 new route files (viewings, offers, reservations, deals, documents with multipart upload, signature envelopes, invoices, payments, payment links, commissions, webhooks); pages for viewings, deals (with stage and milestone actions and blocking reasons), finance |

### Deferred from Phase 3 (tracked)
- A real e-signature vendor and a UAE trust-service (qualified) signature option; provider-side evidence download.
- A real payment gateway, refunds, reconciliation against bank statements, payment-link emails.
- Developer-side off-plan payment plans with escrow release rules; SPA/Oqood registration steps as configurable templates (rules-as-data like the listing gate).
- Deal documents generated from templates (phase 4 template engine); document expiry/legal hold.
- S3/MinIO storage driver (local filesystem driver in use), ClamAV scanner implementation.
- Commission clawbacks, team overrides, payouts.
- Owner statements and ledger export to accounting (phase 5/8).

## Phase 4 - Communication and automation: DONE (mock messaging provider)

| Area | Status | Notes |
|---|---|---|
| Templates | Real | Per-channel editors and validation (email: subject/body, no scripts or header injection; WhatsApp: structured body/header/footer/buttons with Meta-style limits; SMS: GSM-7/UCS-2 segment counting, Arabic aware). Immutable versions (DB blocks deletes); WhatsApp versions need approval by a different person and an edit withdraws approval. Unlayer embedded designer for email (design JSON = source, exported HTML = snapshot) - needs Unlayer account/licence configuration before production |
| Variable resolver | Real | Allow-listed catalogue only, own-property lookups (a test caught `contact.constructor` resolving through the prototype chain - fixed), missing values throw instead of sending blanks, HTML values escaped |
| Inbox and messaging | Real flow, **mock provider** | `MessagingProvider` interface; one outbound path (`sendMessage`) enforcing idempotency, consent/suppression, the WhatsApp 24h session rule and approved templates; provider call happens outside any DB transaction; retryable failures resume under the same key without duplicating; inbound routed to the tenant by receiving number; STOP / Arabic opt-out keywords revoke consent and suppress instantly; delivery status only moves forward; scoped inbox. **No real WhatsApp Business, SMS or email provider is integrated** |
| Segments | Real | Declarative filters only (unknown keys rejected), no raw SQL |
| Broadcasts | Real | Audience snapshotted at prepare time with a recorded reason for everyone skipped; consent re-checked at send time; per-minute throttle; multi-worker safe (FOR UPDATE SKIP LOCKED claims, stale-claim recovery, idempotent per recipient); pause/resume/cancel with reason; retry transient failures, give up on permanent ones; attribution funnel campaign -> replies -> leads -> viewings -> deals |
| Workflow engine | Real | React Flow editor (UI only). Server-side static analysis before publish: schema per node (strict), single trigger, reachability, required branches, cycles, mandatory timeout on event waits, template/consent-purpose/entitlement/permission checks. Versions immutable. Waits are database rows (time and event with timeout branch) resumed by the scheduler/worker. Runs are once per (version, event). Workflows act with a least-privilege identity through the same domain services (consent gate, state machines, audit). Chain depth capped, step cap, disabling cancels in-flight runs |
| Plumbing | Real | Worker feeds every outbox event to workflows; messaging webhook (signed) -> dedupe -> persist -> worker; scheduler ticks campaigns and due waits per tenant |
| API + UI | Real | 27 more route files; pages for inbox/conversation, templates, campaigns/detail, automation list and the React Flow editor |

### Deferred from Phase 4 (tracked)
- Real WhatsApp Business / SMS / email providers (webhook signature schemes, template sync with Meta), email deliverability (SPF/DKIM, bounce handling, unsubscribe headers).
- Segment builder UI, campaign creation UI, template version diff/preview UI, workflow node palette for AI/HTTP/ERP nodes, subworkflows.
- Bot builder and runtime (phase 7), unified inbox assignment/transfer, canned replies, internal notes.
- Temporal runtime behind `WorkflowRuntime` (the MySQL-persisted runtime is the first implementation).

## Phase 5 - Property management: DONE (domain, API and read-only UI; write UI via API)

| Area | Status | Notes |
|---|---|---|
| Portfolios, ownership, management agreements | Real | Co-ownership shares capped at 100% under a unit row lock; one active agreement per portfolio |
| Leases (parties, term, rent schedule, addenda) | Real | Whole-month terms; unit row lock plus inclusive date-range overlap check, so no contradictory occupancy even under concurrency. Leases do not change `units.status` |
| Rent schedule | Real | Generated with exact fils allocation: instalments always sum to the contract total (annual x months / 12) |
| Activation gate | Real | Driven by the versioned `lease.activation` regulatory rule (registration ref, SIGNED contract via a completed envelope, optional deposit). Rule values are ILLUSTRATIVE and need review by a UAE tenancy specialist |
| Rent payments | Real | Reuses finance `createSucceededPaymentInUow`; allocated oldest-first under row locks; overpayment refused |
| Security deposits | Real | Append-only movements; deduction needs reason + step-up and cannot exceed the balance; refund only after the lease ends |
| Renewal / termination | Real | Renewal creates a linked draft with the same parties; optional tenant-setting cap (`lease.max_renewal_increase_pct`) with manager override + reason. The platform makes no legal claim about permitted increases. Termination cancels future instalments |
| Sweeps | Real | Daily idempotent: end finished leases, flag overdue rent once, 90/60/30-day expiry notices once each (`lease_milestones`); wired into `runSweeps` |
| Maintenance | Real | Tickets, vendors, quotations, approval (threshold setting `maintenance.approval_threshold`), work orders, append-only events, SLA hours by priority (4/24/72/168), SLA breach sweep, SLA report |
| Inspections | Real | Templates, scheduled/in-progress/completed/signed, per-item version, offline sync with client mutation ids (replays no-op) and conflict reporting instead of overwrite |
| Owner statements | Real | Rent collected - management fee - maintenance cost per portfolio and month; draft recomputed, frozen when issued |
| API | Real | 40+ routes under `/api/v1` (portfolios, ownerships, leases, maintenance-tickets, vendors, inspections, statements) |
| UI | Partial | Portfolios/statements read-only; lease detail has activate/attach/deposit/rent/renew/terminate actions; maintenance has a log-ticket form. Quotes, work orders and inspections are API-only. Demo data is in `npm run db:seed` |
| Tests | Real | `tests/leases.test.ts` (14): schedule maths, overlap + concurrency, activation gate, rent allocation under concurrency, deposits, renewal cap, sweeps, tenant isolation, maintenance flow, SLA, offline sync conflicts |

### Deferred from Phase 5 (tracked)
- Write forms for leases/tickets/inspections in the web UI; the mobile inspector app itself (Phase 8) - only the sync API exists.
- Automatic Ejari/Tawtheeq submission (manual reference entry only).
- Surplus-rent credit handling, late fees, utilities billing, vendor payments/invoice matching.
- Owner statement PDF/e-mail delivery and payout execution.

## Phase 6 - Compliance: DONE (mock screening; illustrative rules)

| Area | Status | Notes |
|---|---|---|
| KYC/KYB profiles | Real | One per contact. Identity number and date of birth are AES-256-GCM encrypted; views expose last 4 only; reveal needs step-up + reason and is audited. A material edit resets an approved profile to draft |
| Maker-checker | Real | Submitter cannot approve; approval blocked by open hits/cases, expired documents; high risk or confirmed match needs `compliance.override` |
| UBO graph | Real | Contact-to-contact ownership links, cycle refusal, 100% shareholding cap, effective-percentage resolution through chains, 25% beneficial-owner threshold (illustrative constant) |
| Screening | Mock | `ScreeningProvider` adapter + mock provider with a fictional watchlist. Hits are opened automatically, but ONLY a human with `screening.dispose` + step-up + written reason can close one. Known false positives are not re-raised on re-run |
| Cases | Real | Auto-opened for hits, assign/note/escalate/close with append-only events; closing needs a resolution; clearing with a confirmed match needs override |
| Risk scoring | Real | Deterministic, every point tied to a named factor; weights illustrative; high-risk country list is a tenant setting |
| Deal gate | Real (opt-in) | `registerDealGate`: with tenant setting `compliance.kyc_required_for_deals=true`, a deal cannot leave `reserved` until the buyer has approved, unexpired KYC and no open hits/cases |
| goAML-style export | Real (format only) | XML hand-off for cases closed as reported, identity masked. NOT validated against the FIU schema and not a filing channel |
| DSR | Real | Due date stored in DB (`compliance.dsr_days`, default 30 - confirm with counsel); access package; erasure anonymises contact + message bodies and states what was retained and why; overdue sweep notifies once |
| Retention / legal holds | Real | Holds block erasure and retention; `contact_archived` policy applied only on request (dry-run default, step-up to apply); AML retention window is a setting (default 1825 days, illustrative) |
| Sweeps | Real | KYC expiry and DSR overdue wired into `runSweeps` |
| API / UI | Real / Partial | ~30 routes; read-only `/compliance` overview page |
| Tests | Real | `tests/compliance.test.ts` (14) |

### Deferred from Phase 6 (tracked)
- Real screening/PEP provider integration, ongoing monitoring/re-screening schedule, adverse-media.
- Retention policies for `kyc_profile` and `message` entities (schema accepts them; only `contact_archived` is applied).
- Write forms for KYC/cases in the web UI; goAML schema validation and filing channel.

## Phase 7 - Intelligence and analytics: DONE (mock AI provider; heuristic baseline model)

| Area | Status | Notes |
|---|---|---|
| Lead scoring | Real | Versioned, immutable models. v1 is a rules baseline (ILLUSTRATIVE weights); a logistic model can be trained from the tenant's own won/lost leads (pure TypeScript, deterministic 80/20 hold-out, AUC + accuracy stored). Every score stores model version, features and ranked reason codes. Nationality, language and name are deliberately not features |
| Model governance | Real | Training only ever creates a DRAFT; a human with `scoring.manage` activates it; held-out AUC below 0.60 needs an explicit acknowledgement; needs at least 30 closed leads |
| Rescoring | Real | Bounded sweep (`rescoreOpenLeads`) in `runSweeps`: re-scores open leads when stale (24h) or from an older model version |
| Bot builder + runtime | Real | Graph with static analysis (structure, config, reachability, wiring, loops must pass through a question); immutable published versions; sessions pinned to a version; answer validation (text/number/phone/email/choice); step cap; "human/agent" always hands off, creating a task for the owner and an outbox event |
| AI node | Mock provider | `AiProvider` adapter (mock only). Controlled: allow-listed tools run by the runtime (`search_listings`: read-only, published listings, max 3), no DB access for the model, strict JSON output schema, per-answer and per-session token caps (`BOT_AI_TOKEN_CAP`), any failure routes to a handoff path |
| Bot delivery | Adapter | `deliverBotReplies` sends through the normal consent-checked outbound path; wiring inbound messages to `botReceive` is not automatic yet |
| Dashboards | Real | `sales`, `manager` (scoped like the lists), `property` and `compliance` (need tenant-wide access); dashboard page is role-aware |
| Warehouse export | Real | Incremental (timestamp + id cursor), step-up, audited; no names/emails/phones; person ids replaced with a keyed pseudonym derived from `FIELD_ENCRYPTION_KEY` |
| API | Real | scoring, bots, sessions, dashboards, exports routes |
| Tests | Real | `tests/intelligence.test.ts` (13) |

### Deferred from Phase 7 (tracked)
- A real LLM provider adapter, conversation-memory/RAG, bot analytics, A/B tests.
- Auto-routing inbound WhatsApp messages into `botReceive` and sending replies in the same turn.
- Scheduled warehouse delivery (S3/BigQuery sink); the endpoint is pull-based.
- Bot editor UI (graph is editable via API; the React Flow editor from workflows is not yet reused).

## Phase 8 - Enterprise hardening: DONE for the application layer; infrastructure is UNVALIDATED templates

| Area | Status | Notes |
|---|---|---|
| SSO (OIDC) | Real | Authorization-code + PKCE (S256), state (hashed, single-use, 10 min) and nonce; ID token verified in-process (RS256 only, issuer, audience, expiry, nonce, verified email, allowed domain, login-hint match); encrypted client secret; https-only endpoints; one domain per connection; optional JIT provisioning with a non-admin role; `enforce` disables password login for the domain (`sso_required`); IdP MFA trusted only when the connection says so. Tested against an in-test fake IdP, NOT against a real provider |
| SSO login button | Real | "Sign in with single sign-on" on the login page (workspace + email) |
| SAML | Deferred | Not implemented (XML-signature handling should come from a vetted library) |
| Data-processing policy + sub-processor register | Real | Per-tenant allowed regions, cross-border switch, approved/pending/blocked sub-processors with DPA date. Enforced before messaging and e-signature provider calls; no policy means no restriction (existing behaviour). Payment and AI providers are not yet gated |
| Usage metering + quotas | Real | Monthly meters (`messages_sent`, `ai_tokens`) with `<meter>.monthly` caps; sends are reported as blocked (not thrown) at the cap so broadcasts continue; usage summary API. Per-minute API rate limits stay global (per-tenant plan limits not yet configurable) |
| Mobile | Server side only | Device registry (register/revoke), generic mutation journal (client ids make retries no-ops), batch sync endpoint for inspections with conflict reporting. The iOS/Android app itself is NOT built |
| DR / backup | Real scripts, drafted runbook | `scripts/backup.sh` (consistent dump incl. triggers, optional AES-256, verification) and `scripts/restore-drill.sh` (throwaway DB; checks tables, append-only triggers) were run against the local MySQL. `docs/runbooks/disaster-recovery.md` has placeholders for measured RPO/RTO |
| Container / Kubernetes | Partly validated | `infrastructure/docker/Dockerfile` (not built here), `infrastructure/k8s/base` (renders with `kubectl kustomize`; not applied to a cluster) |
| Helm | Unvalidated | `infrastructure/helm/reales` (no helm binary available: run `helm lint` / `helm template`) |
| Terraform | Unvalidated | `infrastructure/terraform` AWS me-central-1 skeleton (no terraform binary; assumes an existing VPC) |
| Security checks | Real (static) | `tests/security/config.test.ts`: headers/CSP, every API route uses the shared wrapper, only login/logout/SSO routes are unauthenticated and rate limited |
| Load test | Script only | `tests/load/k6-smoke.js` (k6 not installed here; never run) |
| Fixes found by the new tests | Real | Concurrent first messages to one contact raced on conversation creation (now handled) |
| Tests | Real | `tests/hardening.test.ts` (13), `tests/security/config.test.ts` (3) |

### Deferred from Phase 8 (tracked)
- SAML, SCIM provisioning, per-row KMS envelope encryption and key rotation tooling, WAF/DDoS, penetration test, SOC 2/ISO evidence collection.
- Real load baselines and autoscaling tuning; chaos/failover drills; multi-region topology (a data-residency decision).
- Mobile application (React Native/PWA) and push notifications; admin UIs for policy, quotas and sub-processors (API only).

## Real-estate CRM extras: DONE (API + pages in the app)

| Feature | Status | Notes |
|---|---|---|
| Lead-to-listing matching | Real | Deterministic 0-100 score (budget 40, bedrooms 30, area 30) with plain-language reasons; purpose/type and "more than 10% over budget" are hard exclusions. Panel on every lead (share/dismiss); reverse view per listing via API. Daily sweep persists strong (>=70) matches and notifies the assigned agent once per pair |
| Saved searches | Real | Criteria saved per user; run on demand in the app; alerts for listings published since the last run, once per listing; pause/resume |
| In-app notifications | Real | Private per user, deduplicated, unread count in the navigation, `/notifications` page with mark read / mark all |
| Valuation (comparables) | Real | Median price per sq ft of closed sales (12 months) plus 5%-discounted asking prices in the same community/type/bedroom range; refuses to estimate with fewer than 3 comparables; stored with its comparables; labelled an indication, not a certified valuation |
| Referral partners and fees | Real | Partner register, one referral per lead, fee % frozen at referral time, settlement from the closed deal's calculated commission (sweep or manual), payment marked with step-up, void with reason. No payout is executed |
| Tests | Real | `tests/crm-extras.test.ts` (7) |

### Deferred
- Matching uses published listings only; no off-plan inventory matching, no WhatsApp/e-mail delivery of alerts (in-app only), no ML ranking.
- Valuation has no external market data, no adjustment for floor/view/condition, no certified-valuer workflow.
- Referral fee payout through finance (currently a status change).

## Onboarding and data exchange: DONE (API + pages in the app)

| Feature | Status | Notes |
|---|---|---|
| Outbound system e-mail | Real adapter | `Mailer` with SMTP (nodemailer, `SMTP_URL` + `MAIL_FROM`) and an in-memory mock. Production without SMTP refuses to start sending rather than pretending. In development the mock prints mails (with links) to the server log. Not tested against a real SMTP server |
| Password reset | Real | Forgot-password page; identical response for every address; one mail a minute per account plus IP and account rate limits; 1-hour single-use token (only its hash is stored); newest link voids older ones; success revokes all sessions and clears lockout; no mail for disabled or SSO-enforced accounts. Verified live against the dev server |
| Invitations | Real | Invite from the Users page (non-admin roles), 7-day single-use link, accept page sets the password and activates the account, resend voids the old link |
| CSV import | Real | Contacts, leads, units. Check first (nothing is written), row-level errors, in-file and existing-record duplicates, then a single confirmed commit; rows go through the normal domain functions so permissions, quotas, routing and audit apply; max 5,000 rows / 2 MB; downloadable templates |
| CSV export | Real | Contacts, leads, listings, units; exactly the caller's visible records; needs `export.data`; audited; spreadsheet-formula injection neutralised |
| Fix found on the way | Real | Timestamps written through model creates with `mysqlDate()` text were shifted by the server's UTC offset (4 h on a Gulf server); the repository now converts them to real dates |
| Tests | Real | `tests/onboarding.test.ts` (11) |

### Deferred
- E-mail delivery has only been exercised with the mock; bounce handling, templates per tenant and branding are not built.
- Import: no field mapping UI (columns must match the template), no listings or deals import, no background processing for very large files.

## Workspace, portals and remaining UIs: DONE (API + pages in the app)

| Feature | Status | Notes |
|---|---|---|
| Calendar | Real | One agenda per month merging tasks, viewings, rent due dates, lease endings, inspections, maintenance SLAs, privacy-request deadlines and KYC expiries; each source uses the same scope as its own list. `.ics` download (RFC 5545: escaping, 75-octet folding). Subscription URLs / two-way sync with Google or Outlook are NOT built |
| Task centre | Real | `/tasks` (mine / whole team for managers), create, reschedule, complete, overdue marking; reminder sweep notifies once when a task is due within the hour and once when it becomes overdue |
| PDF documents | Real, Latin text only | Payment receipt, tenancy agreement DRAFT summary (watermarked, not a legal contract), owner statement, offer letter. Open in the browser or save as an immutable document version. Arabic text cannot be rendered by the built-in font: non-Latin characters print as "?" |
| Owner and tenant portals | Real | Separate login role with no CRM permissions, bound to one contact. Owners: their portfolios, leases (with tenant name), ISSUED statements (+PDF), maintenance. Tenants: their lease and rent schedule, raise maintenance requests for an active lease. Staff invite/revoke from "Portal access". Tenant rent payment online is NOT built |
| Arabic / right-to-left | Partial | Language switch (cookie), RTL layout, translated navigation, sign-in and portal headings. Page content is still English; the Arabic strings are a first draft needing native review |
| Maintenance workflow UI | Real | Ticket page: triage, quotes, approve (threshold rules enforced), work order, start, complete, close, cancel, history |
| Inspections UI | Real | Checklist templates, scheduling, item editor (saves through the same conflict-aware sync as the mobile app), complete, sign-off |
| Compliance UI | Real | KYC page per contact (identity details, documents, ownership links, screening, hit disposition, cases, submit/approve/reject), data-request log with access package download and erasure |
| Bots UI | Real | Bot list, flow editor (JSON) with validation messages, publish/enable, test console |
| Settings UI | Real | Usage and quotas, SSO connections, data-processing policy, sub-processor register |
| Security fix | Real | Starting or answering a bot session now needs `bot.manage` (it previously needed only a login) |
| Tests | Real | `tests/workspace.test.ts` (7) |

### Still not possible or not done (needs people, accounts or infrastructure I do not have)
- Real providers: WhatsApp/SMS/e-mail delivery, e-signature, payment gateway, sanctions/PEP screening, LLM, portal feeds. Adapters and mocks exist; none has been connected to a live service.
- A UAE legal/compliance review of the illustrative regulatory rules, risk weights and contract wording.
- Penetration test, accessibility audit, load baseline; validating Helm/Terraform; running the Docker image in a cluster.
- Native iOS/Android app; SAML/SCIM; certified valuation; online rent payment; full Arabic content.

## Enterprise detail pass (migrations 048-051)

Real (typechecked and built; **not browser-tested, no automated tests yet**):
- **Design system and shell**: new tokens/components in `apps/web/app/globals.css`; grouped, icon sidebar with active state (`(app)/sidebar-nav.tsx`).
- **Leads**: drawer with contact (new or existing, searchable), status (open stage), source, campaign, hot flag, assign-to (admin: all active users; branch/unit manager: own branch/unit; agent: self only, enforced in `createLeadCore`), plus financing, timeline, property types, follow-up, expected close, tags, notes. Lead detail shows enquiry and contact panels. Migration 048, 051.
- **Contacts**: list with search and pagination, create/edit drawer, detail page with leads. 16 new profile columns (migration 051).
- **Listings**: search, status/purpose filters, pagination, add (pick an available unit) and edit drawer.
- **Agents and commissions**: internal vs external agent profiles, plan selection by agent type or pinned plan, VAT on commission, approve and mark-paid (step-up), commission and plan pages (migration 049).
- **Roles and permissions**: matrix editor per module and scope, custom roles (system roles are copy-only), assign/revoke on Users page, last-admin and escalation guards. Existing tables and seeder were reused.
- **Availability**: weekly working hours and time off per agent (Dubai time), free-slot finder, and `scheduleViewing` refuses bookings outside them (migration 050). Agents with no hours are unrestricted.
- **Broadcasts**: 5-step wizard (channel, audience builder with live count, approved template preview, sending, review) over the existing consent-checked engine.
- `scripts/ensure-triggers.ts` installs the append-only triggers on a database migrated while the host denied CREATE TRIGGER. `MIGRATE_ALLOW_NO_TRIGGERS=1` exists as an explicit opt-in and is off by default.

Also done in the same pass: lead edit drawer and lead-list pagination with follow-up column, clearing optional contact fields (null = erase), "last contacted" refreshed when a call/message/viewing is logged, dashboard with greeting and due follow-ups, inventory management (add developer/project/building/unit, status tiles, filters), deals summary and pagination.

Still open: browser/E2E and unit tests for everything above (local Docker was unavailable and the only local DB is MariaDB 10.4, which the MySQL 8 schema does not target), editing an existing template as a new version in the UI (creation with the Unlayer email editor, WhatsApp and SMS already exists), the always-on worker host with Redis, real provider integrations, pen test, accessibility audit, legal review.

`npm run test:unit` (no database needed) runs 14 checks: permission catalogue, role-template sanity, Dubai time maths, lead/contact/commission/availability validation, and that every API route uses the shared wrapper. All pass. The 220-test database suite has not been re-run since these changes.

Verified on local Docker MySQL 8 (DB env forced to 127.0.0.1:3307 so the live database is never touched): migrations 1-51 rebuild the schema from zero (154 tables) and the full suite ran 251 tests, 249 passing. The two failures were the tenant-isolation schema guard flagging three new tables missing from `TENANT_OWNED_TABLES`; fixed and the isolation suite re-run green (11/11). The new screens have still not been exercised in a browser.

Runtime check against a local dev server and Docker MySQL 8 (local data only): all new pages render (HTTP 200, no error markers) and a scripted 36-step API walkthrough passed 36/36: lead with every new field, owner assignment, edit, call logging stamping "last contacted", contact field clearing, working hours / time off / free slots / double booking, external agent profile and plan, role copy / edit / assign / protect, listing create / edit / search, broadcast setup and audience preview. `tests/agents-availability-roles.test.ts` (4 tests) covers agent-type commission with VAT and payout, availability enforcement, role management, and owner-choice rules; it passes. Not done: a real-browser pass (the Chrome extension was not connected), so layout and interaction of the drawers are unverified.

## Daily-use layer (kanban, search, bulk, insights)

Real and exercised against a local dev server + Docker MySQL 8 (18/18 scripted checks, pages 200):
- **Lead board** (`/leads?view=board`): drag cards between stages (optimistic with rollback, lost needs a reason), hot/overdue markers, per-column totals, filter box. List/board toggle, KPI strip (open, hot, overdue follow-ups, unassigned).
- **Bulk actions** on the list: assign / unassign, move stage, mark hot, tag. Each lead goes through the single-lead function (same permission, scope, audit and history); failures are reported per lead.
- **Global search + command palette** (Ctrl/Cmd+K): contacts (name, company, email, any phone format incl. second phone and WhatsApp), leads, units, listings, deals, and page jump; scope-aware.
- **Insights** (`/insights`): funnel, weekly intake, sources with win rate, campaigns, response speed, loss reasons, deal stages, inventory donut, listing age, agent leaderboard (dependency-free SVG charts).

Not yet built (from the senior review): documents centre UI, saved views and column chooser, duplicate review and merge, unified inbox with live updates, API keys and outbound webhooks, SAML/SCIM, PWA, off-plan payment-plan builder, rent-cheque tracker. Browser pass still pending (extension not connected).

## Organisation, targets, deal checklists, commission slabs (migration 052)

Research notes (UAE brokerage CRMs: PropSpace, Ruby, PropCRM; global: Follow Up Boss, Lone Wolf): the recurring expectations are lead repooling, duplicate handling across portals, transaction checklists with compliance, commission engines with tiers, cheque tracking for rent, renewal notices and owner statements. This pass covers the transaction, commission and organisation parts; lead repooling and the rent-cheque register are NOT built yet.

- **Teams**: leader (one per team, enforced), members with roles, parent/child hierarchy with loop protection, branch link, archive; Organisation page manages them.
- **Targets** (`/targets`): per person / team / branch / company, by month / quarter / year, for closed value, closed deals, new leads, viewings done. Progress is computed from real records; "behind" = more than 10 points under the share of the period elapsed. Visibility follows role (agent: own + own team; branch manager: own branch; admin: all). Branch managers can only set targets inside their branch.
- **Deal checklists** (`/checklists`): templates per deal type and property kind (ready / off-plan), UAE starter sets (secondary sale, off-plan, residential lease: starting points, not legal advice), copied onto each new deal, stage gates (required item blocks that stage until done or waived), waiver needs a manager and a reason, due dates, extra items per deal, full audit.
- **Commission slabs**: a plan can step the rate and/or the agent's share up as the agent's closed value this year (Dubai calendar) crosses thresholds; the slab reached before the deal applies to the whole deal; the other split lines rebalance proportionally and always total 100%; the applied slab and year-to-date are stored on the calculation.
- New permissions: `deal.checklist.manage`, `target.read`, `target.manage`. Run `npm run db:sync-roles` after deploying so existing workspaces get them (custom roles are untouched).
- Verified locally: 30/30 scripted API checks, 3 new database tests (checklist gating and waiver rules, slab application, teams and targets), 6 new pure tests.

## Blueprint gap pass (Banke CRM blueprint mapped onto this CRM; migrations 053-055)

The attached blueprint describes a different codebase (NestJS/Prisma/Postgres, separate Communications and AI services). Its **capabilities** were mapped onto this CRM and the ones that were missing here were built:

- **Lead pools and repooling** (`/pools`): pools with a daily claim limit per agent, atomic claim (two agents cannot both win), release-to-pool with a reason; repool rules (no first response / no activity for N minutes, hot-only, max repools) that put the lead back in a pool, hand it to the next agent, or alert managers. The clock runs from the last assignment, so a fresh lead is never snatched back. Runs inside the existing `runSweeps`.
- **Call log** (`/calls`, "Log call" on a lead): direction, outcome, duration, notes, follow-up; one write updates the lead timeline, last-contacted, first-response and follow-up; per-agent statistics (volume, answer rate, talk time, callbacks) scoped by role.
- **Inbound lead sources** (`/lead-sources`, public `POST /api/v1/ingest/leads/{publicId}`): HMAC-SHA256 signed by a per-source secret (stored encrypted, shown once, rotatable), Meta-style `field_data` and batch support, Meta verification handshake, de-duplication by sender id and by contact, rejected deliveries recorded, optional routing to a pool. Meta lead ads need a connector (Zapier/Make) that posts the form fields; the Graph API fetch for bare `leadgen_id` events is not built.
- **Commission payout requests** (`/payouts`): agent requests their share of approved commissions (VAT and tax-invoice number for external agents); finance approves (step-up) / rejects (reason) / pays (reference); nobody decides their own; a commission can sit in only one live request.
- **Noticeboard** (`/noticeboard`): company or branch notices, pin, schedule, expiry, acknowledgement required, read receipts; branch managers may only post to and manage their own branch's notices.
- **Support desk** (`/support`): anyone raises a ticket; requester sees only their own; desk replies, internal notes, assignment, status, priority, response-time target (urgent 2h, high 8h, normal 24h, low 72h), overdue flag.
- Verified locally: 38/38 scripted checks over HTTP, 14 new database tests (pools, repool, calls, inbound leads, payouts, noticeboard, support), unit tests for payload mapping.
- A real bug found and fixed on the way: dates passed to raw SQL as JS Dates are shifted by +4h by the driver in this setup; raw queries must pass `mysqlDate(...)` text. Earlier targets and slab queries had the same flaw and were corrected.
- After deploying: run `npm run db:migrate` then `npm run db:sync-roles`. New permissions: `pool.claim`, `pool.manage`, `call.log`, `call.read`, `payout.request`, `notice.manage`, `support.manage`, `leadsource.manage`.

Not built from the blueprint: the BIMA-style assistant with tool policy, Google Workspace (Gmail/Calendar) sync, WhatsApp conversation sync with a hosted provider, Odoo and portal feed sync, KYC document upload UI, the separate Communications/AI services (this CRM keeps them in-process behind provider interfaces), a mobile client.

## Listings enterprise, syndication and public website (migrations 056-057)

- **Listing workspace** (`/listings/[id]`): details, amenities (catalogue with Arabic labels and Property Finder codes), photos / floor plans / brochure / video / virtual tour, price and compliance, activity; quality score; share link; duplicate; refresh; 90-day expiry sweep. Media is content-addressed (`tenantId/sha256`) on local disk or any S3-compatible bucket (hand-written SigV4, verified against AWS's published vector).
- **Portals** (`/distribution`): per-account encrypted credentials, Test connection, feed or API mode (API mode needs a successful test), secret feed URL (`/api/v1/feeds/{token}`) for Bayut and Property Finder, per-listing channel switches, queued delivery with retry. The Bayut and Property Finder field mappings and the PF API paths are best effort: both contracts are private, so confirm against the spec the portal gives you when you get credentials.
- **Public website** (`/p/{slug}`, settings at `/website`): search, listing pages, gallery with lightbox, English/Arabic with RTL, enquiry form that creates a lead (rate limited, honeypot), brochure PDF, sitemap, robots, JSON-LD. Own animated stylesheet (`app/p/site.css`), tenant colour drives all accents.
- **Client PDF**: tick listings on `/listings`, "Create client PDF" (table and/or property pages, prices, photos, floor plans, validity, note). With `?lead=` it is logged on the lead.
- **Filters and sorting**: basic plus advanced filters in the URL on `/leads` and `/listings` (removable chips), sortable column headings, search that queries the database as you type. Other list tables get client-side column sorting and a row filter box (`components/table-tools.tsx`); that sorts only the rows on the page.
- **Overview pages**: `/leads/overview`, `/listings/overview` (KPIs, charts, needs-attention lists linking back to pre-filtered lists).
- Checked: typecheck, production build, unit/security tests, and `scripts/smoke-listing-views.ts` (every sort and filter combination executes against the migrated schema; the database is empty so it proves the SQL, not the results).
- Not done yet: soft delete across models (designed, not built), database tests for the listing module, browser walkthrough of the new pages, live Bayut/PF credentials.
- After deploying: `npm run db:migrate`, `npm run db:sync-roles`; set `PUBLIC_BASE_URL` (feeds and public media links) and, on Vercel, S3 storage env vars because local disk is not persistent.

## Enterprise pass 3: soft delete, modules, HR, lifecycle, locations and maps (migrations 058-063)

- **Soft delete (058, 059)**: 23 business tables (contacts, leads, listings, units, buildings, projects, developers, tasks, viewings, templates, segments, campaigns, workflows, bots, vendors, portfolios, saved searches, referral partners, notices, support tickets, lead pools, documents, organisations) carry `deleted_at` / `deleted_by`; normal reads skip them (Sequelize paranoid plus `deleted_at IS NULL` in the raw queries). `/trash` lists, restores (parent must be live first) and, for administrators with a second-factor step-up, erases for good. Delete guards: published listing, unit with a listing or live lease, building with units, project with buildings, contact with open leads, running campaign, pool with waiting leads. Unique names/unit numbers only collide among live rows (generated `live_key` column). Deliberately not soft-deleted: finance, commissions, deals, offers, leases, compliance/KYC, audit, outbox, identity.
- **Modules and automation (`/settings/modules`)**: 27 modules can be switched off per company; the menu, pages (via `proxy.ts` + layout) and API (`api()` wrapper) of a disabled module close; dependencies are enforced both ways; core modules cannot be turned off. 15 automation settings (auto-assign, listing expiry days / auto-expire / auto-archive, e-mail notification switches, attendance and leave rules, broadcast consent, quiet hours) are stored in `tenant_settings`. Every setting listed is wired into behaviour: auto-assign, transfer reason, listing expiry/auto-expire/archive, the e-mail switches, attendance and leave rules, HR expiry warnings. (Broadcast consent and checklist rules stay enforced always; they are not switchable.)
- **E-mail notifications (061)**: `notifyUser` writes the in-app notification and queues an e-mail (when the company switched that e-mail on); the scheduler sends it with retries (`email_queue`). Lead assigned, follow-up overdue, daily digest, HR expiry alerts, listing expiring. Requires `SMTP_URL`; without it mail stays queued.
- **Listing lifecycle (060)**: draft, published, unpublished, expired, closed (sold, rented, withdrawn, optionally linked to the deal), archived; reopen; bulk close/archive; expiry and archive sweeps honour the settings.
- **Locations, property facts, maps (063)**: UAE location catalogue (emirate, community, sub-community) with approximate centre coordinates and fields for the Bayut and Property Finder location ids; "Add listing" can create the property (location, building, unit) in one step with BUA, plot area, category, type, floor, view, completion status, ownership, year built and a live price-per-sqft; 21 property types. Map view on Listings, location tab with a draggable pin, maps on the public website (list/map toggle, listing page). Pins fall back to the community centre and are drawn faded. Maps use OpenStreetMap tiles (set `NEXT_PUBLIC_MAP_TILES` for another provider; mind the tile usage policy for production traffic). Only Dubai and Abu Dhabi have listing-rule jurisdictions, so new properties in other emirates are refused with a clear message until their rules are added.
- **Portal feeds**: new fields (sub-location, location id, plot size, price per sqft, completion status, ownership, build year, availability, utilities) added to the Bayut and Property Finder XML. The Property Finder type codes and tag names come from memory of the legacy feed and public descriptions, not from a current specification: confirm with each portal.
- **Human resources (062, `/hr`)**: employees (profile, manager, shift, documents with expiry), salary history with encrypted IBAN (needs `hr.salary`), configurable leave types (entitlement, accrual, carry-forward, gender, notice, maximum run, document rule), balances, requests with working-day counting, approvals by the manager or HR (never your own), calendar; attendance with live check-in/out, breaks (lunch, tea, prayer), lateness against the shift, live board (15 s polling), timesheet, HR corrections with a reason, auto-close of forgotten check-outs; letters (offer, appointment, confirmation, warning, NOC, salary certificate, experience, relieving) from editable templates, issued with a number, PDF, e-mailed with the PDF attached; HR documents; announcements; celebrations (birthdays, anniversaries, new joiners, occasions, holidays). New permissions `hr.read`, `hr.manage`, `hr.salary`, `hr.leave.approve`, `hr.attendance.manage`, `hr.letters`, and an "HR Manager" role. Not built: mobile geofenced check-in (payroll, rosters, encashment and reviews were added afterwards, see the addenda). Letter PDFs are Latin script only (Arabic text prints as "?").
- **Leads**: status strip (every stage, won, lost, hot, overdue, unassigned, never contacted, in a pool) on `/leads`.
- **Verified**: typecheck, production build, unit tests, and database tests run against a throwaway local MySQL: soft delete (6), listing enterprise (10), HR (9), property lifecycle (8), plus the existing suites (see below).
- **After deploying**: `npm run db:migrate`, `npm run db:sync-roles` (new permissions), optionally `npm run db:seed:team` for a manager and an agent. Set `SMTP_URL`, `MAIL_FROM`, `APP_URL`, `PUBLIC_BASE_URL`, and S3 variables on Vercel.
- **Not done**: a mobile app does not exist in this repository, so nothing syncs to one (notifications, listings and leads are available through the web app and the API). Google Workspace and hosted WhatsApp sync, a conversational assistant and a KYC upload screen remain unbuilt.

### Addendum: payroll, payslips, KYC upload, lead transfer (migration 064)

- **Payroll (`/hr/payroll`, needs `hr.salary`)**: a run per month built from each employee's salary in force at month end, prorated for part-month joiners and leavers, less approved unpaid leave and (setting `hr.payroll.deduct_absence`, on by default) unexplained absence, both at gross / 30 per day. One-off earnings or deductions with a reason on draft payslips (kept across a recalculation). Approve (second factor) numbers and freezes the payslips (`PSL-202609-0001`); "mark paid" releases them to employees (`/hr/payslips`, PDF). A plain CSV (employee, IBAN, net) for the bank upload needs the second factor and is audited. It prepares pay only: no bank transfer, and the CSV is not an official WPS SIF file. Not built: overtime rules, end-of-service gratuity, loan schedules, tax/pension (not applicable in the UAE for most staff), WPS SIF.
- **KYC document upload**: the KYC panel on a contact now uploads a file (PDF or image) straight to Documents and attaches it with its type and expiry.
- **Lead transfer**: `/leads` "Transfer leads" with a preview count; reason required unless the company switches that off.
- **Browser-level check**: the app was started against a throwaway database with a sample workspace and a signed session, and 20 pages (dashboard, leads, lead and listing overviews, listing map view, listing workspace, every HR page including payroll and payslips, trash, modules, portals, website, notifications, campaigns) returned 200 with their real headings; HR check-in, payroll creation and module switch-off (page panel plus 403 from the API) were exercised over HTTP. A person has not clicked through the screens, so layout and the map tiles are unchecked visually.

### Addendum 2: rosters, encashment, performance, assistant, calendar sync, WhatsApp Cloud (migrations 065-066)

- **Shift rosters (`/hr/roster`)**: a roster row overrides one date with another shift or a day off (night shifts, rotations, swapped weekends). Late marks, the half-day rule, auto-close, timesheets, the live board and payroll absence all follow it.
- **Leave encashment**: leave types can be marked encashable (annual leave by default). Encashing drops the balance at once and adds `basic / 30` per day to the next payroll run; approving that run marks it paid. Cancelling returns the days.
- **Performance reviews (`/hr/performance`)**: review cycles with a 3, 4, 5 or 10 point scale, one review per active employee with their manager as reviewer; goals with weights and progress, self-assessment, manager rating, HR final rating and outcome. Employees see their manager's rating only once the review is final; a cycle closes only when every review is final.
- **Assistant (`/assistant`)**: plain-words questions (hot leads, follow-ups overdue, listings expiring or without photos, who is late or on leave, find a person or unit) answered by fixed read-only tools under the asker's own permissions, with links. Rules first, no credentials needed. Optional language-model front end: with `ANTHROPIC_API_KEY` set (model via `ASSISTANT_MODEL`, default claude-haiku-5-5), a question the rules do not understand is mapped to one of the fixed commands (or a find request); the model sees only the question text, never CRM data, and anything it returns that is not an allowed command is discarded, so it cannot run anything itself. Tested with a faked API; not run against the live Anthropic API. It is a command assistant, not a free-form chatbot.
- **Calendar sync**: each user has a secret subscription link (`/calendar`, "Sync with Google Calendar, Outlook or Apple Calendar") serving their own agenda as iCalendar; calendar apps follow it read-only and can be rotated. This is a one-way feed, not a two-way Google Calendar sync. Gmail sync is not built (it needs a Google Cloud OAuth app and Google's review).
- **WhatsApp Cloud (Meta) provider and `/channels`**: send, signed inbound webhooks (batched deliveries are split into one event each), delivery statuses, the subscription handshake, encrypted per-account tokens. Written from Meta's published formats and tested with simulated Meta payloads and a fake HTTP client; it has not been run against a live WhatsApp Business account. A CRM template whose components carry `meta: { name, language }` (the name and language it was approved under in Meta) is sent as that Meta template with its body variables in order; business-initiated messages and broadcasts outside the 24-hour window use this. A template without a Meta name goes as plain text, which Meta refuses outside the window. Needs `META_APP_SECRET` and `META_VERIFY_TOKEN`.
- **Still not built**: a mobile app (a separate project; the REST API and the mobile sync endpoints it would use exist), two-way Google Calendar and Gmail sync, an assistant that answers free-form questions from CRM data (it routes questions to fixed commands only).

### Addendum 3: blueprint gap pass (lead capture forms, next best action)

Checked against the blueprint's functional module map (the PDF on the Desktop). Added what the map lists and was still missing without needing outside accounts:
- **Landing form and QR code**: a "website" lead source now has a hosted page (`/f/{endpoint id}`, English and Arabic) and an SVG QR code for it (Lead sources table). Submissions go through the same inbound path as every other source (de-duplication, routing, pools, event log); the same person twice in a day is one lead; a honeypot and a per-IP limit stop bots.
- **Next best action** on every open lead ("What to do next"): assign it, make first contact, overdue follow-up, hot lead gone quiet, set a follow-up, re-engage, share new matching listings, stuck in a stage. Plain rules over facts about the lead, not predictions.
- Still open from the map: telephony integration (calls are logged by hand), semantic search and AI lead summaries (need an embeddings/LLM account), document folder policies, ledger/accounting integration, a mobile client.

### Addendum 4: document folder policies and a derived ledger (migration 067)

- **Document folders (`/documents`)**: folders carry rules: restricted (only tenant-wide document managers can see or open them, checked on every read so tightening applies at once), default expiry, a retention period (the document cannot be deleted or moved out before it ends), accepted kinds, and "must be attached to a lead, contact, listing or deal". Uploading into a folder or moving a document applies the rules; the owner and document managers are warned a month before a document expires (once per document and date). One library page lists everything the person may open.
- **Ledger (`/ledger`, tenant-wide finance access)**: a general ledger worked out from invoices, payments, commissions and payouts, so it cannot disagree with the finance screens. Every entry balances (the code refuses to produce one that does not) and carries the id of its source record. Journal CSV for import into Odoo, Zoho Books, QuickBooks or Xero, and a trial balance per currency. Account codes are fixed (1100 bank, 1200 receivable, 1300 VAT recoverable, 2100 VAT payable, 2200 commission payable, 2300 customer deposits, 4000 income, 5000 commission expense). Not built: configurable chart of accounts, period close, a push integration with a specific accounting system, fixed assets, owner-statement and rent postings.

### Addendum 5: plain-words search, lead summary, telephony and installable app (migration 068)

- **Smart listing search**: type "2 bed apartments in Dubai Marina under 2m" on Listings or ask the assistant. Fixed rules (no model, nothing leaves the server) turn the sentence into the ordinary Listings filters (price ranges, "2m" and "150k", bedrooms, type, rent or sale, furnishing, community from the location catalogue) and show what was understood; unknown words stay a text search.
- **Lead summary**: a card on the lead page that writes the picture of the lead from recorded facts only (source, stage age, what they want, budget, calls, messages, viewings, last contact, what is outstanding). It is rule-composed, so every sentence traces to a record; an LLM rewrite is not wired in.
- **Telephony (Twilio)**: administrators connect Twilio on `/calls` (account SID, auth token stored encrypted and never shown again, company number). Twilio's call-status webhook (`/api/webhooks/voice/twilio/<tenant>/status`) writes finished calls into the call log with the right lead and agent; the callback is rejected unless Twilio's signature matches, and a call id is stored once (`call_logs.provider_sid`, unique per tenant). Click-to-call from the lead page rings the agent's profile mobile first, then bridges the lead. Calls from numbers matching no contact are ignored. Tested with faked HTTP and computed signatures; **not verified against a live Twilio account**.
- **Installable app (PWA)**: web manifest, icons, a service worker and an offline page, so the CRM can be added to a phone's home screen and opens full screen. The service worker caches only the offline page and icons, never CRM data. This is not a native iOS/Android app and there is no offline editing.
- **Still not built**: a native mobile app, two-way Google Calendar/Gmail sync (needs a Google Cloud OAuth app), embeddings-based semantic search and LLM-written summaries, and live verification of the WhatsApp, Bayut, Property Finder and Twilio integrations (each needs the provider's account).

### Addendum 6: native-client groundwork (bearer tokens and an offline journal)

- **Bearer-token login**: a native app logs in with `x-client: native` and receives the session token in the response body (browsers still get only the httpOnly cookie). Every API route then accepts `Authorization: Bearer <token>`; such requests skip the Origin check, which exists to stop cross-site cookie abuse and does not apply to a header a browser never adds by itself. MFA verification and logout accept the bearer token too. Tested in `tests/api-native-token.test.ts`.
- **`@reales/mobile-core` (`packages/mobile-core`)**: an offline mutation journal (ordered queue, idempotency key per change, replay on reconnect, stop on offline/5xx/429, conflicts handed to the app, never-acceptable changes moved to a rejected list, single replay at a time, corrupt-store safe). Storage and fetch are injected so it runs in React Native. Unit-tested (4 tests).
- **Still not built**: the React Native / Expo screens themselves, push notifications, and App Store / Play Store packaging. These need a device or simulator to build and verify, which this environment does not have.

### Addendum 7: contact duplicate merge

- **Merge (`POST /api/v1/contacts/{id}/merge`, panel on the contact page)**: moves a duplicate's leads, calls, viewings, offers, deals, invoices, messages, documents and timeline to the contact you keep, fills empty fields from the duplicate, archives the duplicate into the Trash and audits the counts moved. Needs tenant-wide contact access and a recent step-up. Consent is personal and is never copied (it stays with the archived duplicate), and contacts with a legal hold, KYC profile or privacy request are refused. The list of tables to move is read from the database, so later tables are included automatically; a row that would break a unique rule stays with the duplicate and is reported as left behind. Tests: `tests/contact-merge.test.ts`.

### Addendum 8: write screens for leases, portfolios and compliance cases

- **Leases (`/leases`)**: "+ New lease" drawer (unit, tenants found by search, term, annual rent, instalments, deposit, Ejari reference) over the existing `POST /api/v1/leases`, which builds the rent schedule and refuses overlapping active leases. Needs `lease.manage`.
- **Portfolios (`/portfolios`)**: create a portfolio for an owner contact and assign units to it (share % and start date) over the existing portfolio and ownership APIs. Needs `portfolio.manage`.
- **Compliance cases (`/compliance`)**: open a case against a KYC profile, add notes, and close with an outcome and written resolution, over the existing case APIs. Needs `case.manage`.
- Correction to the earlier audit: the Settings page already had SSO, data-processing policy, sub-processor and quota forms, so those were not missing.
- These three screens are typechecked but have not been opened in a browser; the server rules behind them are covered by existing tests (`pm`, `compliance`).

## Enterprise pass 4: API keys and webhooks, photoshoots, saved views, commission claims, Google Workspace (migrations 069-072)

Gap analysis against the Laravel migration prompt (`LARAVEL_MIGRATION_PROMPT.md`, which describes the NestJS/Prisma CRM, not this codebase): its 10 domains were mapped onto this CRM and four areas that were genuinely missing were built. Typecheck, unit tests (40) and the production build pass. **The new database suites were written but NOT run: Docker Desktop would not start in this session, so there was no MySQL 8 to run them against.** Run them before relying on any of this (see "Before deploying").

- **API keys and outbound webhooks (`/integrations`, migration 069)**: keys look like `rk_<8 hex>_<secret>`, only the sha256 is stored, the full key is shown once. A key acts as its creator with only the permissions ticked (never more than the creator still holds, never `apikey.manage`, `webhook.manage`, `role.manage`, `tenant.manage`, `session.manage`, `sso.manage`, `quota.manage`, `hr.salary`, `user.create`), has no second factor so step-up never validates, and cannot manage keys or webhooks. Creating one needs a fresh step-up. Webhook endpoints: https only, destination checked when saved and again when the socket connects (private, loopback, link-local and metadata addresses refused), signing secret encrypted and shown once, HMAC-SHA256 over `timestamp.body` in `X-Reales-Signature`. Deliveries are queued in the same transaction as the domain event (`emitEvent`), so a rolled-back change sends nothing; the scheduler sends them with backoff (8 tries), an endpoint failing 20 in a row is switched off with a reason, failed deliveries can be retried by hand.
- **Photoshoots (`/photoshoots`, migration 070)**: request (record-scope checked against the listing), schedule with a photographer (no overlapping bookings per photographer, row-locked), start, deliver (file count recorded; the files themselves go through listing media), cancel with a reason. Notifications and events at each step.
- **Saved views and column chooser (migration 070)**: "Views and columns" on Leads and Listings. A view stores the page's filters, columns and sort, private by default, optionally shared; a default view opens once per tab. It stores no data, so record scope still applies when someone opens a shared view. The column chooser hides columns client side and remembers the choice per browser.
- **Commission claims (`/claims`, migration 071)**: batches of approved, unpaid, unrequested commissions with a database-enforced single live claim per commission. Stages draft, submitted, verified, approved, scheduled, released (plus rejected, cancelled, reversed). Item-by-item checking, evidence required before verification, step-up on approve, release and reverse, release only on or after the Dubai-calendar date, one transaction marks every commission paid, reversal makes them claimable again. Four-eyes (setting `finance.claims.strict_segregation`, on by default): builder cannot verify, verifier cannot approve, approver cannot release, releaser cannot reverse; with it off the builder still cannot approve. Append-only decision log (DB triggers). Payout requests and one-by-one "mark paid" now refuse commissions that sit in a live batch. New roles: `finance_officer` gains create/verify/release; new `finance_controller` has approve/reverse.
- **Google Workspace (`/google`, migration 072)**: per-user OAuth, tokens AES-GCM encrypted and never returned by any endpoint or page; state is an encrypted, expiring blob bound to the signed-in user. Calendar: open tasks and scheduled viewings are pushed to the primary calendar and kept in step (updates, deletes), other Google events come back as anonymous busy blocks (no titles stored) which `scheduleViewing` and the free-slot finder respect; Calendar push notifications mark the account dirty (public endpoint, authenticated by a per-channel secret). Gmail is opt-in and uses the `gmail.metadata` scope: sender, recipients, subject and date only, linked to contacts the mailbox owner can see, shown only to that owner on the contact page. Disconnect revokes at Google and deletes synced data.
- New permissions: `apikey.manage`, `webhook.manage`, `photoshoot.request`, `photoshoot.manage`, `claim.read|create|verify|approve|release|reverse`, `google.connect`. New modules (switchable in Settings): `claims`, `photoshoots`, `integrations`, `google`.

### Before deploying
`npm run db:migrate`, `npm run db:sync-roles`; set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PUBLIC_BASE_URL` (https) and register `<PUBLIC_BASE_URL>/api/v1/google/callback` as the OAuth redirect; the scheduler must be running (webhook delivery, Google sync, claim due notices). Run `tests/api-keys-webhooks`, `tests/photoshoots-views`, `tests/commission-claims` and `tests/google-workspace` against MySQL 8 (the isolation schema guard also covers the 11 new tables).

### Known limits
- Google is tested only against a scripted fake (no live Google account, no verification of the OAuth consent screen; `gmail.metadata` is a restricted scope and needs Google's review for production use). Gmail push (Pub/Sub) is not built; mail is polled every 10 minutes. Calendar sync is one primary calendar per user, 90-day window.
- API-key calls bypass the browser Origin check by design (bearer) and share the per-tenant rate limit; there is no per-key rate limit yet. Webhook payloads are the raw domain events, with no per-field redaction.
- The column chooser acts on the first table in the page; the board view has no table.
- Browser walkthrough of the new screens has not been done.

## UAE readiness pass (migration 074)

First run of the **whole** database suite against MySQL 8.4 (portable server, no Docker), including the pass-4 suites that had never run. Result: all 56 database files and 55 unit tests pass, typecheck and production build pass.

Fixed:
- **`npm run typecheck` broke the build.** It ran `tsc -b --noEmit false`, which wrote a `.js` file beside every `.ts` source (349 files). Next.js then picked up the emitted `apps/web/next.config.js` instead of `next.config.ts` and failed on `__dirname`. The script is now `tsc --noEmit -p tsconfig.json`. `*.tsbuildinfo` is no longer tracked.
- **"Today" was a UTC date in compliance-critical code.** Between 00:00 and 04:00 Gulf time the listing publication gate, KYC expiry, lease and rent sweeps, regulatory rule lookup, listing expiry and others still saw yesterday. So an expired Trakheesi permit or KYC passed for four hours, and due dates were a day out. Everything now uses `dubaiDay()` (`packages/domain/src/time.ts`, UTC+4, no DST).
- **The calendar showed UTC clock times.** A 10:00 viewing showed as 06:00, and early-morning events sat on the previous day. The calendar now groups events and shows times in Gulf time.
- **Phone numbers:** `+971 050 …` (trunk 0 kept) and `50 123 4567` (no trunk 0) now normalise to E.164.
- **Tax invoices:** new Finance settings for legal name, **VAT TRN** (15 digits, validated) and address (new `text` setting type). Invoices now have a PDF (`GET /api/v1/invoices/:id/pdf`, link and "Save to documents" on /finance). It is titled "Tax Invoice" with the supplier TRN, number, issue date, per-line VAT rate and amount, and totals. Without a TRN it is titled "Invoice" and says why. Drafts and void invoices are watermarked.
- **Tenant isolation:** `webhook_deliveries.endpoint_id` had no foreign key. Migration 074 adds the `(tenant_id, endpoint_id)` key, after removing any rows that would break it. The schema guard now treats unique indexes scoped by a tenant-composite FK as tenant-scoped. It documents the two random-token lookups (`api_keys.key_prefix`, `connected_accounts.channel_id`) as global by design.
- `tests/assistant.test.ts` was stale: it turned Listings off while Photoshoots and Claims, added later, still depended on it.

Second part (migration 075):
- **Customer TRN:** contacts have an optional VAT TRN (15 digits, validated). It is on the contact form and contact page, and printed on the tax invoice with the customer address.
- **Invoices in other currencies:** an invoice not in AED needs `fxRateToAed`, or it is refused. The PDF shows the rate and states the VAT and total in AED.
- **Invoice and receipt numbers** take the year from the Dubai date. In the first four hours of 1 January they used to get last year.
- **Arabic in PDFs:** set `PDF_FONT_ARABIC` (and optionally `PDF_FONT_ARABIC_BOLD`) to a font with Arabic and Latin glyphs. Text containing Arabic is then shaped, ordered right-to-left (a simplified bidi in `pdf-bidi.ts`), wrapped on logical word order and right-aligned. Everything else stays in Helvetica. Checked at glyph level with Tahoma: names, addresses, numbers and brackets come out in the right order. Without the font, Arabic still prints as "?".
- The PDF watermark no longer changes the font size of text that continues onto a new page.

Still open for the UAE market:
- Most page content is still English. Arabic PDFs need a font deployed and configured; the bidi is simplified (no explicit embedding controls) and has not been checked by an Arabic reader.
- The seeded DLD, ADREC and ADGM rules and the Ejari and Tawtheeq lease rules are marked illustrative and need sign-off by a UAE compliance specialist. There is no Sharjah, Ajman or RAK jurisdiction yet.
- Live providers (WhatsApp, SMS, e-mail, e-signature, payment gateway, sanctions/PEP screening, Bayut/Property Finder API, LLM) are adapters and mocks only.
- `tests/contact-merge` timed out once (130 s against a 90 s limit) when run in a batch on a loaded laptop. It passes alone in 6 s.

## AI assistance (OpenAI + Gemini) and UAE calculators (no migration)

- `packages/domain/src/ai.ts`: one gateway for every model call, over OpenAI (chat completions) and Google Gemini (generateContent) with plain `fetch`, no SDK.
  Off unless the workspace setting `ai.enabled` is on AND the server has `OPENAI_API_KEY` and/or `GEMINI_API_KEY`. `ai.provider` picks the first
  provider; the other is the fallback. Phones, e-mails, Emirates ID, IBANs and document numbers are masked before sending unless
  `ai.allow_personal_data` is on (PDPL: a deliberate controller decision). Every call is audited (`ai.completion` / `ai.failed`: task, provider,
  model, tokens; never the prompt or answer). Output tokens are capped at 2,000 per call.
- `ai-features.ts`:
  - `draftListingCopy`: English and Arabic title and description from the listing's own facts, in a professional, luxury or friendly tone.
    Needs `listing.manage`. Nothing is saved; the agent reviews the draft and saves through the normal edit, so the publication gate still applies.
    A draft that contains a figure above 10 that is not in the listing's facts is refused (no invented sizes, prices or distances).
  - `translateText`: English to Arabic and back.
  - `suggestReply`: the next inbox reply, in the customer's language. Needs `inbox.send`, is scope-checked, and sends nothing.
- The chatbot's `bot.ai_answer` step uses the gateway when AI is available, and the mock provider otherwise.
- `uae-calculators.ts` (pure functions):
  - Dubai cost to buy: DLD 4%, admin or Oqood fee, trustee fee, agency commission and mortgage costs, with VAT.
  - Mortgage: Central Bank LTV bands, 25-year cap and the 50% debt-burden check.
  - Golden Visa: the AED 2M property threshold.
  - Dubai rent increase: Decree 43/2013 bands.
  - The fees are the commonly published defaults and every one can be overridden.
- API:
  - `POST /listings/:id/ai-copy`, `POST /ai/translate`, `GET /ai/status` and `POST /conversations/:id/suggest-reply`, rate-limited.
  - `POST /calculators/{buy-cost,mortgage,golden-visa,rent-increase}`.
  - Errors: AI unavailable returns 503 `ai_unavailable`; bad calculator input returns 422.
- UI:
  - "Draft with AI (EN + AR)" on the listing overview.
  - "Suggest reply (AI)" in the inbox.
  - A UAE calculators page with the translate helper.
  - The AI settings group in Settings > Modules.
  - Every AI button is hidden when AI is unavailable.
- Tests: `tests/unit/uae-calculators.test.ts` (calculators, masking, numbers) and `tests/ai.test.ts` (on/off, provider order, fallback, masking, listing draft, invented-figure guard) with a fake HTTP client.
