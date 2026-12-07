---
title: "TLS"
aka:
- "Transport Layer Security"
- "SSL"
definition: "The protocol that encrypts and authenticates connections such as HTTPS, by checking the server's certificate."
status: draft
related:
- lesson:smart-home-radios/tls-on-small-devices
- term:certificate-pinning
---
It only protects a device if the device checks the certificate's chain, expiry and name. Small devices often skip one of those checks.
