---
title: Secure element
aka:
- SE
definition: A separate tamper-resistant chip that generates and keeps keys inside and performs crypto on behalf of the main processor.
status: draft
related:
- lesson:embedded-security/keys-and-storage
- term:i2c
---
The key never leaves it. Designs still leak when the secure element hands a session key to the processor over an unprotected bus.
