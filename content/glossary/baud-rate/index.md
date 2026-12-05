---
title: Baud rate
aka:
- bit rate
definition: The speed of a serial link in bits per second, such as 115200; both ends of a UART must use the same one.
status: draft
related:
- lesson:wired-interfaces/uart-consoles
- term:uart
- term:logic-analyzer
---
The shortest pulse in a capture of a UART line is one bit, and one divided by its length is the baud rate. A wrong baud rate turns readable text into garbage, which is the most common console problem.
