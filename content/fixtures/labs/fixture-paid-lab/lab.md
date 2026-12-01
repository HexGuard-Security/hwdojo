---
title: Fixture Paid Lab
summary: Fixture Lab behind a Pass, to exercise Paid access before the SWD Labs exist.
minutes: 10
status: published
access: paid
board: hwdojo-cam
tools: [uart-adapter]
firmware: firmware/image.hex
flag:
  word: paid
  length: 29
  encoding: xor8:0x5A
  version: 1
learn:
  - Fixture content
---
Fixture content: the uart-console firmware behind a Pass.
