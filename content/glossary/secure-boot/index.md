---
title: Secure boot
aka:
- Verified boot
definition: A boot process that runs firmware only if its digital signature checks out against a key the device trusts.
status: draft
related:
- lesson:embedded-security/secure-boot
- term:chain-of-trust
- term:root-of-trust
---
Each stage checks the next before running it. Many chips support it but leave it off until a fuse is blown, so the first test on any device is whether a modified image still boots.
