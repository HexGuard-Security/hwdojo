---
title: "RTOS"
aka:
- "Real-time operating system"
- "FreeRTOS"
definition: "A small operating system kernel, linked into firmware, that switches between tasks with their own stacks."
status: draft
related:
- lesson:advanced-firmware-reverse-engineering/rtos-firmware
---
Calls to the task-creation function list every task's entry point and name. Tasks pass data through queues, which leads you from input to parser.
