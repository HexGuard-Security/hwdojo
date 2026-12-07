---
title: GATT in depth
summary: How the Attribute Protocol stores everything as handles, types and permissions, how GATT builds services, characteristics and descriptors on top, the operations and error codes you'll see, how to enumerate a device with nRF Connect, bluetoothctl and bleak, and what the results tell you about its security.
minutes: 25
status: draft
---
## Everything is an attribute

Once a phone connects to a BLE device, nearly everything it does goes through the **Attribute Protocol (ATT)** and the **Generic Attribute Profile (GATT)** built on it. The device is a **GATT server** holding a table of attributes; the phone is a **client** that reads, writes and subscribes to them. Enumerating that table is the BLE equivalent of reading a datasheet's register map: it shows what the device can do, and often which of those things anyone can do.

## The Attribute Protocol

Each attribute has four parts:

| Part | Size | Meaning |
| --- | --- | --- |
| **Handle** | 16 bits | Its address in the table (0x0001 to 0xFFFF) |
| **Type** | 16- or 128-bit UUID | What it is |
| **Permissions** | Not sent over the air | Readable or writable, and whether encryption, authentication or authorisation is required |
| **Value** | Up to 512 bytes | The data |

Standard 16-bit UUIDs are shorthand for 128-bit UUIDs built on the **Bluetooth base UUID**: `0000xxxx-0000-1000-8000-00805F9B34FB`. Vendor services use their own random 128-bit UUIDs (or 16-bit ones they've bought from the SIG, such as `FE59` for Nordic's DFU service).

### Operations

| Operation | ATT opcode | Response? | Typical use |
| --- | --- | --- | --- |
| Read | 0x0A (Read Request) | Yes | Read a value |
| Write | 0x12 (Write Request) | Yes | Change a value, with confirmation |
| Write without response | 0x52 (Write Command) | No | Fast or streaming commands |
| Notification | 0x1B | No | The server pushes a changed value |
| Indication | 0x1D | Confirmed by the client | Pushed values that must arrive |
| Exchange MTU | 0x02 | Yes | Agree a bigger packet size than the default 23 bytes (20 bytes of value) |

### Error codes that tell you something

| Error | Code | Means |
| --- | --- | --- |
| Read not permitted / write not permitted | 0x02 / 0x03 | The attribute doesn't allow that operation at all |
| Insufficient authentication | 0x05 | Pair (with an authenticated method) first |
| Insufficient authorisation | 0x08 | The application refuses this client |
| Insufficient encryption | 0x0F | Encrypt the link first (pair or use a bond) |
| Invalid attribute value length | 0x0D | Wrong size: useful when guessing a command format |

An error of 0x05 or 0x0F is the device doing its job. A sensitive operation that **succeeds without pairing** is the finding.

## GATT: services, characteristics, descriptors

GATT organises attributes into a hierarchy using special attribute types:

| Declaration | UUID | Contains |
| --- | --- | --- |
| Primary service | `2800` | The service's UUID; the service runs until the next service declaration |
| Characteristic | `2803` | Its **properties**, its **value handle** and its UUID |
| Characteristic value | (the characteristic's UUID) | The data itself |
| Client Characteristic Configuration (CCCD) | `2902` | Write `01 00` to enable notifications, `02 00` for indications |
| Characteristic User Description | `2901` | A human-readable name, if the developer added one |

::figure[A smart lock's attribute table as an enumeration shows it: services, their characteristics, and a CCCD that turns on status notifications.]{src="./attribute-table.svg" alt="Rows of attributes. Handle 0x0001, type 2800: primary service Generic Access (1800). 0x0003, 2A00: Device Name hw-lock1, read. 0x0010, 2800: primary service Device Information (180A). 0x0012, 2A26: Firmware Revision 2.4.1, read. 0x0020, 2800: primary service vendor FFF0. 0x0022, FFF1: Command, write. 0x0024, FFF2: Status, notify. 0x0025, 2902: CCCD, write 01 00 to turn notifications on. 0x0030, 2800: primary service DFU (FE59). A note says services group characteristics, and each characteristic has a declaration, a value handle and optional descriptors such as the CCCD."}

**Properties** are a bitmask in the characteristic declaration:

| Bit | Property |
| --- | --- |
| 0x02 | Read |
| 0x04 | Write without response |
| 0x08 | Write |
| 0x10 | Notify |
| 0x20 | Indicate |
| 0x40 | Authenticated signed writes |

Properties say which operations are **offered**; permissions (not visible until you try) say which are **allowed** and under what security.

### Services you'll recognise

| Service | UUID | Characteristics worth reading |
| --- | --- | --- |
| Generic Access | 1800 | Device Name (2A00), Appearance (2A01) |
| Device Information | 180A | Manufacturer (2A29), Model (2A24), Serial Number (2A25), Firmware Revision (2A26), Hardware Revision (2A27) |
| Battery | 180F | Battery Level (2A19) |
| Heart Rate | 180D | Measurement (2A37) |
| Nordic UART Service | 6E400001-B5A3-F393-E0A9-E50E24DCCA9E | RX (…0002, write), TX (…0003, notify): a serial port over BLE |
| Nordic Secure DFU | FE59 | Firmware updates |
| Vendor services | Random 128-bit or bought 16-bit | The device's real functions |

A **DFU service** is always worth a note in an assessment: if it accepts unsigned images, or can be entered without authentication, it's a route to replacing the firmware ([OTA updates](lesson:device-ecosystems/ota-updates) covers what good update security looks like).

## Enumerating a device

Always use a device you own or are authorised to test.

**nRF Connect** (phone or desktop): connect, and it lists every service and characteristic with its properties; tap to read, write or subscribe. It's the fastest first look.

**bluetoothctl** on Linux:

```text
$ bluetoothctl
[bluetooth]# scan on
[bluetooth]# connect C8:2E:47:11:22:33
[hw-lock1]# menu gatt
[hw-lock1]# list-attributes
Primary Service (Handle 0x0020)  /org/bluez/hci0/dev_C8_2E_47_11_22_33/service0020
        0000fff0-0000-1000-8000-00805f9b34fb  Unknown
Characteristic (Handle 0x0022)   .../service0020/char0021
        0000fff1-0000-1000-8000-00805f9b34fb  Unknown
[hw-lock1]# select-attribute 0000fff2-0000-1000-8000-00805f9b34fb
[hw-lock1:/service0020/char0023]# notify on
[CHG] Attribute .../char0023 Value: 01 64
```

**bleak** (Python), for a repeatable record of the whole table:

```python
import asyncio
from bleak import BleakClient

async def main(address):
    async with BleakClient(address) as client:
        for service in client.services:
            print(f"[service] {service.uuid}  {service.description}")
            for char in service.characteristics:
                line = f"  [{char.handle:#06x}] {char.uuid}  {','.join(char.properties)}"
                if "read" in char.properties:
                    try:
                        line += f"  = {(await client.read_gatt_char(char)).hex(' ')}"
                    except Exception as error:   # e.g. insufficient authentication
                        line += f"  ! {error}"
                print(line)

asyncio.run(main("C8:2E:47:11:22:33"))
```

Save the output as evidence: it shows exactly what an unpaired client could read.

## Reading the results

| What you see | What it suggests |
| --- | --- |
| Every characteristic readable without pairing, including serials and configuration | No link-layer security at all |
| Reads fail with 0x05 or 0x0F until you pair | Link-layer security is in use; check which pairing method ([Pairing and bonding](lesson:bluetooth-low-energy/pairing-and-bonding)) |
| One write characteristic and one notify characteristic in a vendor service | A command channel: the app speaks a vendor protocol over it |
| A Nordic UART service | A text or binary console, sometimes a debug interface left enabled |
| A DFU service | Firmware updates over the air: check signing and access |

### Vendor command channels

Many devices put their whole application protocol inside one write characteristic and one notify characteristic. The phone app builds commands, and sometimes "authenticates" with a token or a value derived from the device's address. To understand it, combine three sources:

- **Sniffed or logged traffic** (the next Lessons and Android's HCI snoop log, which records the phone's own Bluetooth traffic when enabled in developer options);
- **The app**, decompiled and read as in [Companion apps](lesson:device-ecosystems/companion-apps);
- **The firmware**, if you can dump it.

The question for an assessment: does the device itself verify that a command comes from an authorised user, with something an observer can't replay? Or does it trust whoever connects and sends the right bytes?

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Judging security from properties alone | Missing that permissions require pairing, or that they don't | Try each operation and record the result |
| Forgetting the CCCD | Never seeing notifications | Write 01 00 to the 2902 descriptor (tools do this with "notify on") |
| Enumerating once with a cached table | Stale handles after a firmware update | Clear the phone's or host's GATT cache |
| Testing writes on someone else's device | Unauthorised changes | Only devices you own or are authorised to test |

## Going further

- **Bluetooth Core Specification**, Volume 3, Parts F (ATT) and G (GATT).
- **Bluetooth SIG Assigned Numbers** for service and characteristic UUIDs.
- **bleak** and **BlueZ** documentation.
- Glossary: [GATT](term:gatt).

## Recap

- ATT stores attributes as a handle, a UUID type, permissions and a value; standard 16-bit UUIDs sit on the Bluetooth base UUID.
- GATT groups them into services (2800), characteristics (2803 declarations with properties and value handles) and descriptors such as the CCCD (2902).
- Properties say what's offered; permissions, discovered by trying, say what's allowed. Errors 0x05 and 0x0F mean security is enforced.
- Enumerate with nRF Connect, bluetoothctl or bleak, and keep the output as evidence.
- Vendor command channels, Nordic UART and DFU services deserve close attention; the key question is whether the device itself authorises commands.
