---
title: "Attestation"
aka:
- "Remote attestation"
definition: "A device signing a statement about its own state, such as which firmware it booted, with a key it protects, so a server can check it."
status: draft
related:
- lesson:physical-access-and-supply-chain/verifying-hardware
- term:secure-element
---
The server refuses devices whose report is unexpected. It depends on the key and the boot measurements being trustworthy.
