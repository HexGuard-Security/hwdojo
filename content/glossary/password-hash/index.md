---
title: Password hash
aka:
- crypt hash
- shadow hash
definition: A one-way transform of a password stored instead of the password itself, such as the $1$ or $6$ entries in /etc/shadow.
status: draft
related:
- lesson:firmware-analysis/hunting-secrets
- term:hardcoded-credentials
---
The prefix names the algorithm: $1$ is MD5-crypt, $5$ and $6$ are SHA-256 and SHA-512 crypt, $y$ is yescrypt, and a 13-character hash with no prefix is old DES crypt. Weak passwords fall quickly to cracking tools whatever the algorithm.
