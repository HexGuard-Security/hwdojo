---
title: Chain of trust
definition: A sequence of boot stages in which each one verifies the next before handing over control, starting from a root of trust.
status: draft
related:
- lesson:embedded-security/secure-boot
- term:secure-boot
- term:root-of-trust
---
The chain is only as strong as its first link and every check along it. A single stage that runs unverified code breaks everything after it.
