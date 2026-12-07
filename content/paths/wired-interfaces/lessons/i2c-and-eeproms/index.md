---
title: "I2C buses and EEPROMs"
summary: How the two-wire I2C bus works, how to find and sniff one, and how to read and change the small EEPROMs that keep a device's settings.
minutes: 16
status: draft
---
## The bus that holds the settings

A UART is a private line between two chips. **I2C** (say "I squared C") is a shared bus: one pair of wires that a processor uses to talk to many small chips on the same board. Temperature sensors, real-time clocks, power managers, touch controllers and battery gauges all sit on it.

For a hardware hacker, the most interesting chip on an I2C bus is usually an [EEPROM](term:eeprom): a small memory, often 256 bytes to 64 KB, that keeps data when the power is off. Manufacturers store the things that must survive a firmware update there:

- Serial numbers, MAC addresses and calibration values.
- Configuration: which features are enabled, which region the device is set to.
- Counters, such as how many times a printer cartridge has been used.
- Occasionally, secrets: a PIN, a licence key or a password hash.

If you can read the EEPROM you can see those values. If you can write it, you can change them.

## Two wires, many chips

I2C uses two signals, plus ground:

- **SCL**, the clock, driven by the chip in charge of the conversation (the **controller**, usually the main processor).
- **SDA**, the data, which either side can drive.

Every chip on the bus is connected to the same two wires. None of them ever drives a line high. Instead, each one can only pull a line **low** or let go of it, and a [pull-up resistor](term:pull-up-resistor) (typically 2.2 kΩ to 10 kΩ) pulls the line back up to the supply when nobody holds it down. This is called [open-drain](term:open-drain) signalling, and it is why two chips talking at once can't damage each other: the worst they can do is both pull low.

It also gives you your first clue on a board: an idle I2C bus sits **high**, with both lines at the supply voltage, and you will often find two resistors near the processor connecting them to it.

::figure[One I2C transaction: the controller writes the device address, the device acknowledges, then data bytes follow, each acknowledged by the receiver.]{src="./i2c-frame.svg" alt="A timing diagram of SCL and SDA writing one byte. START: SDA falls while SCL is high. Then the address 0x50 as seven bits, the write bit, and an ACK where the device holds SDA low on the ninth clock. Then the data byte 0x3C and its ACK. STOP: SDA rises while SCL is high."}

## How a conversation goes

Every I2C exchange follows the same pattern:

1. **START.** The controller pulls SDA low while SCL is still high. Normally SDA only changes while SCL is low, so this is unmistakable: everyone on the bus knows a message is starting.
2. **Address.** The controller clocks out a **7-bit address** and one more bit that says whether it wants to **write** (0) or **read** (1). Each chip has its own address, so only one of them answers.
3. **ACK.** On the ninth clock, the addressed chip pulls SDA low to say "I'm here". If nobody pulls it low, that is a **NACK**: no chip has that address, or it's busy.
4. **Data.** Bytes follow, eight bits each, most significant bit first, each followed by an ACK from whoever received it.
5. **STOP.** The controller lets SDA rise while SCL is high. The bus is free again.

Common clock speeds are 100 kHz (standard mode) and 400 kHz (fast mode). That is slow enough for any logic analyzer, and most analyzer software can decode I2C for you, showing each address, read or write, ACK and data byte.

### Addresses you will meet

Addresses are written in hex, usually as the 7-bit value. A few are worth recognising:

| Address | Usually |
| --- | --- |
| 0x50–0x57 | EEPROMs of the 24-series (24C02, 24C256 and friends) |
| 0x68 | Real-time clocks and motion sensors |
| 0x3C, 0x3D | Small OLED displays |
| 0x0B | Smart battery (SMBus) |
| 0x36, 0x55 | Battery fuel gauges |
| 0x40–0x4F | Current and power monitors, I/O expanders |
| 0x76, 0x77 | Pressure and environmental sensors |

Many chips have **address pins** (often A0, A1, A2) that set the low bits of the address, so several identical chips can share a bus. A 24C02 with A0–A2 tied to ground answers at 0x50; with A0 tied high, at 0x51. If a scan finds a chip at an unexpected address, check how those pins are strapped.

Some tools show the 8-bit form, with the read/write bit included: 0x50 then appears as 0xA0 for a write and 0xA1 for a read. If an address looks doubled, that is why.

## Knowing your EEPROM

The number in a 24-series part name is its size in **kilobits**, not bytes. The size decides how many bytes of location address each read and write needs, and how big a page is.

| Part | Size | Location address | Page size | Notes |
| --- | --- | --- | --- | --- |
| 24C01 | 128 bytes | 1 byte | 8 bytes |  |
| 24C02 | 256 bytes | 1 byte | 8 bytes | The most common settings chip |
| 24C04 | 512 bytes | 1 byte | 16 bytes | Uses one address bit as a block select: appears at two addresses |
| 24C08 | 1 KB | 1 byte | 16 bytes | Appears at four addresses |
| 24C16 | 2 KB | 1 byte | 16 bytes | Appears at eight addresses (0x50–0x57) |
| 24C32 | 4 KB | 2 bytes | 32 bytes |  |
| 24C64 | 8 KB | 2 bytes | 32 bytes |  |
| 24C256 | 32 KB | 2 bytes | 64 bytes |  |
| 24C512 | 64 KB | 2 bytes | 128 bytes |  |

The 24C04 to 24C16 trick catches people out: a 24C16 answers at every address from 0x50 to 0x57, because the top bits of its location are carried in the chip address. A scan that finds eight chips may have found one. Exact page sizes vary slightly between manufacturers, so check the datasheet for the marking on your chip.

## Reading an EEPROM

The 24-series EEPROMs all work the same way. To **read** from a given location (a "random read"), the controller does two things in one transaction:

1. It **writes** the address of the byte it wants (one byte for small chips such as the 24C02, two for larger ones), without any data. This sets the chip's internal pointer.
2. It sends a **repeated START**, the chip's address again with the read bit set, then reads as many bytes as it likes. The pointer moves forward after each byte.

**Writing** is a single transaction: the chip address, the location, then the data bytes. Two details catch people out:

- **Pages.** A write can only fill one page at a time (8 bytes on a 24C02, 64 on a 24C256). Past the end of a page, the chip wraps back to the start of the same page and overwrites what you just wrote.
- **Write time.** After a STOP, the chip spends a few milliseconds storing the data and answers nothing (NACK) until it's done. Good tools wait, or poll for the ACK, before the next write.

Many EEPROMs also have a **write-protect (WP)** pin. Tied high, it makes the chip read-only. If writes are silently ignored, look at what WP is connected to.

## Finding the bus on a board

- **Look for the chips.** An 8-pin chip marked 24C02, 24LC256, AT24C… or similar is an I2C EEPROM. Its datasheet gives the pinout: on most 24-series parts, pin 5 is SDA, pin 6 is SCL, pin 4 is ground and pin 8 is VCC.
- **Look for pull-ups.** Two resistors from two traces up to the supply, near the processor.
- **Measure.** On a powered, idle board, both lines read the supply voltage. With a logic analyzer, SCL shows bursts of a regular clock and SDA changes in step with it.

## Sniffing and talking

Start by **listening**. Clip the analyzer's ground to the board and two channels to SDA and SCL, then capture while the device boots. Most firmware reads its settings from the EEPROM once at start-up, so the capture shows you:

- the EEPROM's address,
- which locations the firmware reads,
- and the values it gets back.

That is often enough to understand the layout before you touch anything.

To **read and write** the chip yourself, use an I2C adapter: a USB tool such as a Bus Pirate, a CH341A-based programmer, or a single-board computer running Linux's `i2c-tools` (`i2cdetect` to scan for addresses, `i2cdump` to read a chip, `i2cset` to write).

Two cautions apply when the chip stays on the board:

- **The processor is on the same bus.** If the device is running, its processor may start its own transaction while yours is in flight, and both will be garbled. Work while the device is idle, or hold the processor in reset.
- **Match the voltage.** Use an adapter set to the board's [logic level](term:logic-level), usually 3.3 V and sometimes 1.8 V.

Before you change anything, **read the whole chip and keep the dump**. A wrong byte in a settings EEPROM can stop a device from booting, and your dump is the only way back.

## A worked example

Here's a session on a Linux single-board computer whose I2C pins are wired to a powered-down target board's EEPROM (with the target's processor held in reset). First, scan the bus:

```
$ i2cdetect -y 1
     0  1  2  3  4  5  6  7  8  9  a  b  c  d  e  f
00:                         -- -- -- -- -- -- -- --
10: -- -- -- -- -- -- -- -- -- -- -- -- -- -- -- --
...
50: 50 -- -- -- -- -- -- -- -- -- -- -- -- -- -- --
...
```

One chip answers at 0x50. The marking says 24C02, so 256 bytes. Dump it:

```
$ i2cdump -y 1 0x50 b
     0  1  2  3  4  5  6  7  8  9  a  b  c  d  e  f    0123456789abcdef
00: 48 57 30 31 02 00 00 00 a4 c1 38 2e 05 91 ff ff    HW01?...??8.??..
10: 53 4e 32 33 31 31 30 30 34 34 31 37 00 00 00 00    SN2311004417....
20: 01 00 00 01 00 00 00 00 ff ff ff ff ff ff ff ff    ?..?............
...
f0: ff ff ff ff ff ff ff ff ff ff ff ff ff ff ff 6d    ...............m
```

Reading it:

- `HW01` at 0x00 looks like a **magic value** and layout version, which firmware checks before trusting the rest.
- Six bytes at 0x08, `a4 c1 38 2e 05 91`, look like a **MAC address**: compare them with the label on the device.
- An ASCII **serial number** at 0x10.
- A row of small flags at 0x20: `01 00 00 01`. Flags like these are where features, regions and modes live. The boot-time sniff tells you which ones the firmware reads.
- A lone byte at the very end (0xFF), `6d`, in otherwise blank space: very likely a **checksum**.

Save the dump (`i2cdump` output, or better a binary read with a tool such as `eeprog` or your adapter's software) before changing anything.

## Checksums

Firmware that cares about its settings checks them. If you change a flag and the device ignores it, resets it to defaults, or reports a configuration error at boot, there's a checksum you haven't updated. Common schemes, from simplest:

| Scheme | How to spot it |
| --- | --- |
| Sum of bytes, modulo 256 (or its two's complement) | Add up the bytes in the region; the stored byte matches the low eight bits, or makes the total zero. |
| XOR of bytes | XOR the region; it equals the stored byte. |
| CRC-8 or CRC-16 | Neither of the above fits. Try common CRC parameters over the region with a tool such as CRC RevEng, or find the routine in the firmware. |

Work out which bytes the checksum covers by trying likely regions (the whole chip except the last byte, or the block up to the checksum). Once you can reproduce the stored value, you can recompute it after every change. The firmware's own check routine, found by following where it reads the last byte, settles any doubt.

## I2C beyond EEPROMs

The same bus turns up in places that aren't obviously "I2C":

- **SMBus**, a stricter cousin used on PC motherboards and in **smart batteries**, where it carries charge levels, cycle counts and the battery's authentication.
- **DDC on HDMI and VGA**, where a monitor's EDID EEPROM sits at 0x50 on the video cable itself.
- **SPD on memory modules**, an EEPROM at 0x50–0x57 describing the RAM.
- **PMBus** on power supplies and voltage regulators: writing to it can change output voltages, which is useful for [fault injection](term:fault-injection) research and dangerous by accident.
- **Sensors and secure elements.** Some [secure elements](term:secure-element) and authentication chips (for example in printer cartridges and accessories) talk I2C; their traffic shows what the host asks and what it trusts.

## When it doesn't work

| Symptom | Likely cause | What to try |
| --- | --- | --- |
| Scan finds nothing | No common ground; SDA and SCL swapped; no pull-ups (the target is unpowered and its pull-ups go to its own supply) | Check ground; swap the wires; enable your adapter's pull-ups or power the target's pull-up supply. |
| Scan finds a chip at every address | SDA stuck low (a chip mid-transaction, or the processor holding it) | Power-cycle; hold the processor in reset; clock SCL nine times to free the bus. |
| Reads return 0xFF everywhere | Wrong location width (one byte vs two), or reading the wrong block of a 24C04–24C16 | Check the part size and use the matching read mode. |
| Writes don't stick | WP pin high; page boundary wrap; not waiting for the write cycle | Check WP; split writes at page boundaries; poll for ACK after each write. |
| Device resets to defaults after your change | A checksum or magic value | Find and recompute the checksum. |
| Garbled reads while the device runs | The processor is using the bus at the same time | Work with the processor in reset or the device idle. |

## Try it on the Bench

[Unlock a keypad through its settings EEPROM](lab:i2c-eeprom) gives you a door keypad with a 24C02 next to its processor, a multimeter and an I2C adapter. Find the chip's pins, sniff the firmware reading its settings, dump the EEPROM, and change the one byte that puts the keypad into service mode.

## Going further

- Read the datasheet of the exact EEPROM on your board, especially its addressing, page size and write-protect sections.
- Capture a boot on any board with an I2C sensor and decode it: identifying chips by address and register pattern is a skill that grows with practice.
- Look up SMBus smart-battery and PMBus specifications to see how much control those buses give.

## Recap

- I2C is a shared two-wire bus: SCL (clock) and SDA (data), open-drain with pull-up resistors, idle high.
- A transaction is START, a 7-bit address and a read/write bit, an ACK, data bytes, and STOP.
- 24-series EEPROMs live at 0x50–0x57 and hold settings that survive updates.
- Sniff the boot-time reads first to learn the layout. Read and save the whole chip before writing, and mind page boundaries and write-protect.
- The part number is the size in kilobits; small parts use one location byte, large parts two, and 24C04–24C16 appear at several addresses.
- Settings often carry a magic value and a checksum: recompute it after a change, or the firmware falls back to defaults.
