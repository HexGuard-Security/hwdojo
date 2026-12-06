---
title: MPU
aka:
- Memory protection unit
definition: Hardware in many microcontrollers that gives regions of memory their own read, write and execute permissions.
status: draft
related:
- lesson:embedded-security/memory-protection
- term:stack-canary
---
Configured well, it stops injected data from running as code and keeps unprivileged tasks away from keys. Many products never turn it on.
