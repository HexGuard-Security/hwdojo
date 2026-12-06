---
title: eFuse
aka:
- OTP
- One-time programmable memory
definition: Bits inside a chip that can be set once and never cleared, used for keys, security settings and anti-rollback counters.
status: draft
related:
- lesson:embedded-security/keys-and-storage
- lesson:embedded-security/debug-lockdown
- term:root-of-trust
---
Blowing a fuse is permanent. Good designs make key fuses readable only by the crypto engine, never by software or debug.
