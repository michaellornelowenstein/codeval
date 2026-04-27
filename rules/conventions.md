# MSI Platform Engineering Conventions

## Architecture Layers

### Gen3 API Surface (MSI.Core.Apis)
- All new business logic lives in Gen3 handlers only.
- No direct calls to AgencyCommonServices from new code; route through Gen3.
- Every new endpoint must register its MediatR handler in the DI container.
- IRequest / IRequestHandler pairs must be one-to-one.

### Gen2 (MSI-PAS-CORE)
- Shared library — zero tenant-specific logic permitted.
- The 41 WebLogging classes are a known violation; do not add more.
- Any new class that references a specific tenant ID or tenant name is an automatic MAJOR.

### Gen1 (MSI-PAS)
- Treat as read-only legacy. No new features.
- AgencyCommonServices delegation is temporary; flag any expansion of that delegation.

## Resilience
- Every outbound HTTP call to an external service (LexisNexis, AIR, CoreLogic, CheckOut,
  Plaid, AppFolio, LeaseTrack, Yardi, SendGrid, etc.) must have:
  - A dedicated Polly bulkhead policy (named, not inline)
  - A retry policy with exponential backoff and jitter
  - A circuit breaker
- Missing any of the above = MAJOR finding.

## Idempotency
- Azure Storage Queue message handlers must check IdempotencyBehavior before processing.
- Missing idempotency check on a queue consumer = MAJOR.

## Secrets
- Zero tolerance for committed credentials in any file, including test fixtures.
- Test JSON files with real connection strings or API keys = BLOCKER.
- All secrets must be sourced from Azure App Configuration or environment variables.

## ACORD / Domain Models
- AcordBM.cs changes must note which repository copy was modified.
- Any change that creates divergence between the two AcordBM copies = MAJOR.
- Insurance values (rates, factors, FNOL type codes) must never be hardcoded; they
  must be config-driven and versioned.

## Observability
- New endpoints must emit structured OTel spans with at minimum:
  - Operation name
  - Tenant ID (as attribute, not in span name)
  - Duration
- Missing OTel instrumentation on a new endpoint = MINOR (MAJOR for financial flows).

## Frontend (MSI-Widget)
- ProductFlowFactory must not hardcode Sales or Payment flows (they are TODO).
- New product flows must register in the factory, not be called directly.

## Testing
- New handlers require a corresponding NUnit test in MSI-QE or MSI-QE-CORE.
- Divergent test coverage between MSI-QE and MSI-QE-CORE is a known issue; prefer
  MSI-QE-CORE for new tests.
- Minimum coverage threshold: 80%.