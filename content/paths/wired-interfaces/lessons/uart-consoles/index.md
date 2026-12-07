---
title: Finding and talking to a UART console
summary: How UART works down to the bit, how to find a console's pads and confirm each one, how to work out its voltage and baud rate, which adapter and terminal to use, and what a boot log tells you.
minutes: 18
status: published
---
## The door engineers leave open

Almost every embedded device has a serial console. Engineers use it to watch the board boot, read error messages and type commands while they bring up the hardware. It costs almost nothing to leave on the board, so it usually stays: sometimes on a labelled header, more often on a row of bare pads or test points that nobody fitted a connector to.

The console is a **UART** (Universal Asynchronous Receiver-Transmitter): two data lines, transmit (TX) and receive (RX), plus ground. You met its signalling briefly in [Logic analyzers and serial adapters](lesson:getting-started/logic-analyzers-and-adapters). This Lesson goes all the way down: how the bits are framed, how to find and confirm the pads on a real board, how to choose voltage and speed, and how to read what the device tells you.

## How UART carries a byte

UART is **asynchronous**: there's no clock wire. Both ends agree on a speed in advance (the **baud rate**, in bits per second) and each keeps its own time. To stay in step, every byte is wrapped in a **frame**:

::figure[A UART frame. The line idles high; a low start bit tells the receiver to start timing, then eight data bits follow, least significant first, and a high stop bit ends the frame.]{src="./uart-frame.svg" alt="A waveform over ten cells: idle high, a low start bit, then data bits D0 to D7 carrying 1,0,0,0,0,0,1,0 for the byte 0x41, then a high stop bit and idle high again."}

1. The line **idles high** (at the logic supply voltage).
2. A **start bit** pulls it low for one bit time. The falling edge is the receiver's signal to start its clock.
3. **Five to nine data bits** follow, almost always eight, **least significant bit first**. The byte 0x41 (`A`, binary 01000001) goes out as 1, 0, 0, 0, 0, 0, 1, 0.
4. An optional **parity bit** (even or odd) gives a crude error check. Consoles almost never use it.
5. One or two **stop bits** return the line high, ready for the next start bit.

This is written as **8N1**: eight data bits, no parity, one stop bit. It's the default on nearly every console you'll meet, so a byte costs ten bit times. At 115200 baud that's 11,520 bytes a second, plenty for a boot log.

Because each side keeps its own clock, the speeds only need to match within a few percent. The receiver samples each bit in the middle of where it expects it to be. If the clocks drift too far apart over ten bits, the samples land on the wrong bits and you get garbage. That's why the wrong baud rate produces random characters rather than nothing.

## UART is not RS-232

People say "serial port" for both, but they're electrically different, and confusing them can destroy a board.

|  | Embedded UART (TTL level) | RS-232 |
| --- | --- | --- |
| Where you find it | Pads and headers next to the processor | DB9 connectors, old industrial and network gear |
| Idle (logic 1) | High: the supply voltage, e.g. 3.3 V | Negative: −3 V to −15 V |
| Logic 0 | 0 V | Positive: +3 V to +15 V |
| Typical voltages | 1.8 V, 3.3 V, sometimes 5 V | Around ±5 V to ±12 V |
| Adapter | USB-to-TTL serial adapter | USB-to-RS-232 adapter, or a level shifter chip such as a MAX3232 |

A console on a DB9 port, or on a header next to a MAX3232 (or similar) chip, is RS-232. A console on pads next to the processor is TTL-level UART. Never connect an RS-232 port to a TTL adapter, or the other way round: ±12 V on a 3.3 V pin kills it.

## Voltage levels

Even among TTL-level UARTs, the voltage matters. The device's logic supply sets the level, and the adapter must match it.

| Logic level | Where you see it | Notes |
| --- | --- | --- |
| 5 V | Older microcontrollers, Arduino Uno-class boards | Rare on modern devices. A 5 V adapter on a 3.3 V pin can damage it. |
| 3.3 V | Most routers, cameras, IoT devices | The most common. Set your adapter to 3.3 V by default. |
| 2.5 V | Some FPGAs, older SoCs | Uncommon. Needs an adapter or level shifter that supports it. |
| 1.8 V | Modern phone and set-top SoCs, some newer routers | Increasingly common. A 3.3 V adapter's high level is too much for a 1.8 V input; its receiver may also not see 1.8 V as a clean high. |

Measure the idle voltage of the TX pad (see below) before choosing. If it idles at 1.8 V, use an adapter with a 1.8 V setting (several multi-protocol adapters have one) or a bidirectional level shifter between a 3.3 V adapter and the board.

## Finding the pads

Start with a good look at the board, ideally under magnification and in good light. Candidates for a console usually show some of these signs:

- **Three to five pads or holes in a row**, often 2.54 mm (0.1 in) apart, sometimes 2.0 mm or 1.27 mm, near the edge of the board or close to the main processor.
- **Silkscreen labels** such as TX, RX, GND, VCC, DBG, CONSOLE, or reference designators like J3, CN2 or P1 on an unpopulated header. Labels help, but don't trust them blindly: TX might be named from the other side's point of view.
- **Test points** (round pads, often labelled TP12) in a cluster, sometimes in a row of four.
- **One square pad** among round ones. The square one is usually pin 1, and on consoles it's often VCC or GND.
- **Traces** that run from the pads towards the processor rather than towards power parts. A series resistor (often 22–100 Ω) or a small capacitor between the pad and the processor is common.
- **The datasheet.** If you know the processor's part number, its datasheet lists which pins can be UART TX and RX. Following those pins out on the board often leads you straight to the pads.
- **Previous work.** Search the device's FCC ID (printed on the label in the US) for internal photos, and search for the model with "UART" or "serial console": other researchers and the OpenWrt wiki have documented consoles for thousands of devices.

A device with several candidate groups may have several UARTs: one for the console, others wired to a radio module, a sensor or a second processor. Each can be interesting.

## Confirming which pad is which

Measure before you connect anything. The method builds on [Measuring with a multimeter](lesson:getting-started/measuring-with-a-multimeter):

1. **Ground first.** With the board unpowered, use continuity mode with one probe on a known ground (a shield can, the negative terminal of the power jack, a large copper pour). Exactly one pad should beep.
2. **Then voltages.** Power the board and measure each pad against ground while it boots, and again once it's settled.
3. **Read the pattern** using the table below.
4. **Confirm TX with a logic analyzer.** Clip its ground to the board's ground and a channel to each candidate, then capture while the device boots. The pad that toggles in bursts is TX.
5. **The pad left over is probably RX.** It often idles high, held up by a pull-up resistor, and shows no activity until you send something.

| What you see on the pad | Probably |
| --- | --- |
| Beeps to ground in continuity mode | GND |
| Steady supply voltage from power-on, doesn't move | VCC |
| Flickers during boot (the meter jumps around), then settles at the supply voltage | TX: the device is sending |
| Sits at the supply voltage, steady, no flicker | RX (pulled up), or an unused pin |
| Sits near 0 V, not connected to ground | RX without a pull-up, or not a UART pin |

A multimeter averages, so a busy TX line reads slightly below the supply voltage while it's sending (the low bits pull the average down). That dip is often enough to spot TX without an analyzer.

## Finding the baud rate

There is no clock line, so you need the speed before the text makes sense. Zoom into the capture and find the **shortest pulse**: that's one bit time. The baud rate is one divided by the bit time, rounded to the nearest standard rate.

| Shortest pulse | Baud rate | Where you see it |
| --- | --- | --- |
| About 104 µs | 9600 | Older devices, simple microcontrollers, modems |
| About 26 µs | 38400 | Some industrial gear |
| About 17.4 µs | 57600 | Some routers and older Linux devices |
| About 13.5 µs | 74880 | ESP8266 boot ROM messages (its app often uses 115200) |
| About 8.7 µs | 115200 | The most common console rate by far |
| About 2.2 µs | 460800 | Some Wi-Fi modules |
| About 1.09 µs | 921600 | Fast consoles, some Bluetooth modules |
| About 0.67 µs | 1500000 | Rockchip SoCs (1.5 Mbaud) |

Make sure the analyzer samples at least four, better ten, times faster than the bit rate: 1 MHz is enough for 115200, but 1.5 Mbaud needs 10 MHz or more.

Most analyzer software has a UART decoder with an auto-baud option, or you can measure several short pulses and take the smallest. If you have no analyzer, guess: connect the adapter and try the common rates in turn, starting with 115200. The right one turns garbage into readable text at once. Scripts exist that cycle through rates and score the output for readable text, which saves time when a device only prints at boot.

## Choosing an adapter

Any USB-to-TTL serial adapter will do, but they differ in what voltages they support and how reliable their drivers are.

| Adapter type | Typical chips | Voltage | Notes |
| --- | --- | --- | --- |
| Basic USB-to-TTL cable or board | FTDI FT232R, Silicon Labs CP2102, WCH CH340, Prolific PL2303 | 3.3 V or 5 V, often set by a jumper | Cheap and fine for most consoles. Check the jumper: some boards are 5 V by default. Avoid counterfeit PL2303s, whose drivers are blocked. |
| Multi-voltage adapter | FTDI FT2232H or FT232H with a level-select switch | 1.8 V to 5 V | Handles 1.8 V consoles directly. |
| Multi-protocol tools | Bus Pirate, Tigard, Glasgow and similar | 1.8 V to 5 V | Also speak I2C, SPI and JTAG, so one tool covers the whole Path. |
| Development boards | A Raspberry Pi's UART pins, a spare microcontroller board | 3.3 V | Work in a pinch. |

## Wiring the adapter

- **Ground to ground**, first.
- **The device's TX to the adapter's RX.** That is enough to read the log.
- **The adapter's TX to the device's RX** when you want to type.
- **Leave VCC unconnected** when the device has its own power. Two supplies fighting each other, or the adapter trying to power a whole board, cause resets and damage.

For a stable connection, solder a header or thin wires to the pads, or use pogo-pin clips. Holding probes by hand during a long boot rarely works. Hot glue or tape over soldered wires stops them tearing pads off.

If the board resets or misbehaves as soon as you connect the adapter, it may be **back-powering**: current flowing from the adapter's TX into the board's RX and through the chip's protection diodes into the unpowered board. Connect the adapter's TX only after the board is powered, or add a 1 kΩ resistor in series.

## Terminal software

Open the port at the baud rate you found, 8N1, with no flow control. Any of these works:

| Tool | Platform | Example |
| --- | --- | --- |
| `screen` | Linux, macOS | `screen /dev/ttyUSB0 115200` (quit: Ctrl-A then K) |
| `picocom` | Linux | `picocom -b 115200 /dev/ttyUSB0` (quit: Ctrl-A then Ctrl-X) |
| `minicom` | Linux | `minicom -D /dev/ttyUSB0 -b 115200` |
| `tio` | Linux, macOS | `tio -b 115200 /dev/ttyUSB0`, reconnects automatically when the adapter is replugged |
| PuTTY | Windows | Serial, COM port, speed 115200 |

On Linux, the adapter appears as `/dev/ttyUSB0` (FTDI, CP210x, CH340) or `/dev/ttyACM0`. Add yourself to the `dialout` group if you get "permission denied". **Log everything to a file** (`picocom --logfile`, `screen -L`, `tio --log`): boot logs scroll fast, and you'll want to search them later.

Then reset the device: the most interesting output comes at boot.

## Reading the boot log

A device prints to its console from the first moments of boot. Each stage of the boot chain adds its own output, so reading the log tells you what the device is made of before you've typed anything.

::figure[The boot chain. Each stage prints to the same console, so its log is a map of the device.]{src="./boot-chain.svg" alt="Four boxes joined by arrows: Boot ROM (fixed in the chip, often silent), Bootloader (U-Boot or similar, prints 'Hit any key to stop autoboot'), Kernel or RTOS (starts drivers, prints a boot log of chips, memory and partitions), and Application (the product itself, shows a login prompt, shell or debug menu). A bar underneath says the console, UART TX, carries every stage's output, in order."}

Here's a shortened log from a typical home router, with what each part tells you:

```
U-Boot 2016.05 (Mar 04 2022 - 10:22:31 +0800)          ← bootloader and version
CPU:   MediaTek MT7621AT ver 1, eco 3                    ← SoC part number: read its datasheet
DRAM:  128 MiB
SPI-NOR: 16 MiB (w25q128)                               ← flash chip: 16 MB SPI NOR
Hit any key to stop autoboot:  1                        ← a one-second window to interrupt
## Booting kernel from Legacy Image at bc050000 ...     ← where the kernel sits in flash
Starting kernel ...

Linux version 4.14.180 (builder@ci) (gcc 8.4.0) #0 SMP  ← kernel version: check for known bugs
Kernel command line: console=ttyS0,115200 rootfstype=squashfs
5 fixed-partitions partitions found on MTD device spi0.0
0x000000000000-0x000000030000 : "u-boot"                ← the flash layout, with offsets
0x000000030000-0x000000040000 : "u-boot-env"
0x000000040000-0x000000050000 : "factory"               ← often calibration data and MAC addresses
0x000000050000-0x000000ff0000 : "firmware"
0x000000ff0000-0x000001000000 : "config"
VFS: Mounted root (squashfs filesystem) readonly         ← the root filesystem type
init: starting telnetd for debug                         ← a forgotten debug service
Please press Enter to activate this console.
```

From a log like this you learn:

- **The processor and memory**, by part number, which tells you which datasheet to read next.
- **The bootloader, its version and whether it can be interrupted.**
- **The flash type, size and layout**: partition names, sizes and offsets, which you'll want when you dump the firmware.
- **The kernel command line**, which says where the console is and how the system starts.
- **Software versions**, to compare with published vulnerabilities.
- **Mistakes**: debug services, file paths, and sometimes passwords or keys printed by code that was never meant to ship.

Not every device runs Linux. A microcontroller with an RTOS prints something shorter: a banner, a version, perhaps a menu or a command prompt. Those consoles often have **hidden commands** for factory tests. The strings in the firmware list them all, even when `help` doesn't.

## When it doesn't work

| Symptom | Likely cause | What to try |
| --- | --- | --- |
| Random characters | Wrong baud rate | Measure the bit time again; try the rates in the table above. |
| Random characters that change every boot | The device changes speed between stages (e.g. boot ROM at 74880, app at 115200) | Capture the whole boot with an analyzer and decode each part separately. |
| Nothing at all | Not on TX; no common ground; adapter TX and RX swapped | Check ground continuity; swap the data wires. A crossed pair does no harm at matching voltages. |
| Output stops after the bootloader | The kernel uses a different UART, or `console=` points elsewhere, or console output is disabled | Look for other UART pads; read the kernel command line in the bootloader environment. |
| You can read but not type | Adapter TX not reaching device RX; RX disabled in firmware; a series resistor not fitted | Check continuity from your wire to the processor's RX pin. Some production builds disable console input; the bootloader may still accept it. |
| Device resets when you connect | Back-powering through TX, or a ground loop | Connect TX after power-on; never connect VCC; use one ground. |
| Characters doubled or missing when typing | Local echo or line-ending settings | Turn off local echo; set Enter to send CR (most consoles) or CR+LF. |

## Once you have a prompt

A console that asks for a login is not the end. Try what the device's documentation and default settings suggest: many products ship with the same default credentials on every unit, and they are often printed in manuals or public forums. Once in, look around:

- Run `help`, but don't trust it to be complete. Maintenance and factory commands are often left in the firmware and left out of the help text.
- Note anything you find, as you go, in your lab notebook.
- Remember the rules from [Legal and ethical ground rules](lesson:getting-started/legal-and-ethics): a console on your own device is yours to explore; a console on someone else's needs their written permission.

## Try it on the Bench

[Find and talk to a UART console](lab:uart-console) gives you a camera board with four unlabelled pads, a multimeter, a logic analyzer and a UART adapter. Find ground, find TX, measure the baud rate, read the boot log, log in, and find the command the help leaves out.

## Going further

- Read the UART chapter of your target processor's reference manual: it lists every UART, its pins and the clock it's derived from.
- Look up your device on the OpenWrt wiki or in its FCC filing's internal photos before you open it.
- Practise measuring baud rates on your own adapter: send a stream of `U` characters (0x55, which alternates 0 and 1) and the bit time is easy to read on an analyzer.

## Recap

- UART sends each byte in a frame: a low start bit, eight data bits least significant first, and a high stop bit (8N1). There's no clock, so both ends must agree on the baud rate.
- TTL-level UART (1.8, 3.3 or 5 V) is not RS-232 (±12 V); match the adapter's voltage to the device.
- Find ground with continuity, spot TX by its activity during boot, and confirm it with a logic analyzer; the leftover pad is usually RX.
- The baud rate is one over the shortest bit time. Garbage text almost always means the wrong rate.
- Connect ground, then the device's TX to your RX; leave VCC alone. Log everything.
- The boot log maps the device: processor, flash and its partitions, versions, and mistakes.
