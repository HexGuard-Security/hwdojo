---
title: Entropy
aka:
- Shannon entropy
definition: A measure of how random data looks, from 0 (one byte repeated) to 1 (noise); compressed and encrypted data both sit close to 1.
status: draft
related:
- lesson:firmware-analysis/inside-an-image
- term:binwalk
---
An entropy graph of a firmware image shows code and text in the middle, padding at 0, and compressed parts near 1. A flat line near 1 across the whole image, with no signatures, usually means encryption.
