---
title: Reading RTOS firmware
summary: How a real-time operating system like FreeRTOS shapes firmware, and how to find its tasks, queues and the data flowing between them.
minutes: 14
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

## RTOSes you'll meet

| RTOS | Recognise it by | Task creation |
| --- | --- | --- |
| FreeRTOS | `IDLE`, `Tmr Svc` task names; `0xA5A5A5A5` stack fill; strings from `tasks.c`, `queue.c` asserts | `xTaskCreate(fn, name, stack, arg, prio, &handle)` |
| Zephyr | `zephyr`, `k_thread`, `main` thread name, devicetree-generated names, Zephyr version string | `k_thread_create(...)` or static `K_THREAD_DEFINE` tables |
| ThreadX (Azure RTOS) | `ThreadX`, `tx_thread` strings, `TX_THREAD` structures | `tx_thread_create(&thread, name, fn, ...)` |
| NuttX | POSIX-like names, `nsh` shell, `/dev/` paths | `task_create(name, prio, stack, fn, argv)` |
| ESP-IDF (FreeRTOS based) | `esp_`, `app_main`, `wifi`, `tiT` (TCP/IP) tasks | `xTaskCreatePinnedToCore(...)` |
| Vendor kernels | Vendor-specific names | Varies; look for a function called many times at start-up with function pointers and names |

## A worked example: a task table

In an ESP-IDF-based sensor's image, the strings `sensor`, `mqtt_task`, `ota` and `wifi` each appear once. Their cross-references all lead into one function, which calls the same subroutine five times:

```
xTaskCreatePinnedToCore(sensor_task,  "sensor",    4096, NULL, 5, NULL, 1);
xTaskCreatePinnedToCore(mqtt_task,    "mqtt_task", 8192, NULL, 4, NULL, 0);
xTaskCreatePinnedToCore(ota_task,     "ota",       8192, NULL, 3, NULL, 0);
...
```

Five tasks, each with a named entry point. The one handling network input is `mqtt_task`; following what it does with received messages (a queue to `sensor_task`, or a direct call to a command handler) leads to the code an attacker on the network can reach. `ota_task` is where update verification lives.

## Debugging an RTOS

With a debug probe, RTOS awareness helps: OpenOCD's `-rtos auto` (or `rtos` settings in the target config) lets GDB list threads (`info threads`) and switch between their stacks. That turns "the processor is in some function" into "the `mqtt_task` thread is blocked waiting on its queue".

## Recap

- An RTOS kernel switches between tasks, each a looping function with its own stack.
- Recognise it by task-name strings, a context-switching PendSV handler, fill patterns and library signatures.
- Calls to the task-creation function list every task's entry point and name.
- Follow attacker data from the input task, through queues, to the task that parses it.
- Recognise the RTOS from its strings and structures; each has its own task-creation call to anchor on.
- Debuggers with RTOS awareness show every task's stack.
