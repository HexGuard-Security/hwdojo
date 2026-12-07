---
title: Reading RTOS firmware
summary: How a real-time operating system like FreeRTOS shapes firmware, and how to find its tasks, queues and the data flowing between them.
minutes: 10
status: draft
---
## Many jobs at once

Small firmware is one loop: read the sensor, update the display, repeat. Bigger firmware has many jobs (radio, sensors, user interface, cloud connection) with different deadlines, so it uses a **real-time operating system (RTOS)**: a small kernel that switches between **tasks**, each a function with its own stack that loops forever.

The most common is **FreeRTOS**; others include Zephyr, ThreadX, NuttX and vendor kernels. They're linked into the same image as the application, so you'll be reading both.

## Recognising an RTOS

- **Strings** such as task names (`"wifi"`, `"sensor"`, `"IDLE"`, `"Tmr Svc"`) and assertion messages with source file names.
- The **SysTick** and **PendSV** handlers in the vector table doing more than a counter: PendSV saving and restoring registers is a context switch.
- Characteristic constants, such as FreeRTOS's stack fill pattern `0xA5A5A5A5`.
- Known library code: signature tools (Ghidra's Function ID, BinDiff against a build you compiled yourself) can name kernel functions automatically.

## Finding the tasks

Tasks are created with a call like:

```c
xTaskCreate(mqtt_task, "mqtt", 1024, NULL, 5, &handle);
```

So once you've identified `xTaskCreate` (it's called several times near startup, each with a function pointer, a name string, a stack size and a priority), every call to it hands you a task's entry function and its name. That's a table of contents for the firmware.

## Following the data

Tasks pass work to each other through **queues**, semaphores and event groups. The radio task receives a packet and puts it on a queue; a protocol task takes it off and parses it. To follow attacker-controlled data:

1. Start where it enters: the radio, UART or network task.
2. Find the queue it's sent to (`xQueueSend`) and the handle it uses.
3. Find who receives from the same handle (`xQueueReceive`).
4. That receiver is where parsing happens.

Naming queues and tasks as you go turns a maze of function pointers into a readable diagram.

## What the RTOS itself gives you

- **No memory protection by default.** Every task can usually write anywhere, so a bug in one task can take over the whole device.
- **Stack overflows** in tasks with tight stacks, which FreeRTOS only detects if checking is enabled.
- **Debug features**: task lists and run-time statistics, sometimes exposed on a serial console.

## Recap

- An RTOS kernel switches between tasks, each a looping function with its own stack.
- Recognise it by task-name strings, a context-switching PendSV handler, fill patterns and library signatures.
- Calls to the task-creation function list every task's entry point and name.
- Follow attacker data from the input task, through queues, to the task that parses it.
