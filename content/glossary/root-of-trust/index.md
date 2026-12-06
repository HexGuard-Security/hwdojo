---
title: Root of trust
definition: "The first, unchangeable part of a device’s security: usually boot code in mask ROM plus a key hash in fuses."
status: draft
related:
- lesson:embedded-security/secure-boot
- term:chain-of-trust
- term:efuse
---
Everything else is trusted because the root checked it. If an attacker can replace the root, no later check means anything.
