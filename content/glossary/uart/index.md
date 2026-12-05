---
title: UART
aka:
- serial console
- TTL serial
definition: A simple two-wire serial link, transmit (TX) and receive (RX) plus ground, that most boards use for their debug console.
status: draft
related:
- lesson:wired-interfaces/uart-consoles
- lab:uart-console
- term:baud-rate
- term:logic-level
---
A UART sends bytes one bit at a time with no clock line, so both ends must agree on the speed ([baud rate](term:baud-rate)) in advance. The usual setting is 8 data bits, no parity and 1 stop bit, written 8N1. The device's TX connects to the adapter's RX, and vice versa.
