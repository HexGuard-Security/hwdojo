# HW101 and HWDOJO share the application server

The [HW101 repository](https://github.com/HexGuard-Security/hw101) owns its Astro site. HWDOJO pins that source in the `apps/hw101` submodule and implements the server-side features used by the community.

## Rationale

Reusing the account, messaging and moderation features gives community members a consistent sign-in experience while allowing each site to keep its own design, terms and navigation. Running a separate forum application would require a second account integration and another moderation workflow.

## Consequences

- The sites have distinct routes, error pages and account onboarding. Check shared changes against both sites.
- The static build covers general community pages. [ADR 0010](0010-community-pages-rendered-per-request.md) describes per-request rendering for member profiles and forum pages.
- A shared component can affect both sites. Coordinate updates using the [HW101 contribution guide](../ops/hw101.md) and the [community design](../design/2026-12-15-hw101-community.md).
