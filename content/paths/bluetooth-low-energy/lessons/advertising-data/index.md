---
title: Advertising data
summary: Decode a BLE advertisement byte by byte, know the AD types that matter, recognise beacons and company IDs, and spot what devices give away to every phone in range, from names and serial numbers to whether a door is locked.
minutes: 20
status: draft
---
## What every phone can see

A BLE device that wants to be found broadcasts **advertisements** several times a second. Anyone with a phone can receive them: no pairing, no connection, no permission. That makes advertising data the first thing to look at in any BLE assessment, and often the first finding. Devices broadcast their names, models, serial numbers, battery levels and sometimes their state, to everyone nearby.

## The format

A legacy advertisement carries up to **31 bytes** of data, plus up to 31 more in a **scan response** sent when a scanner asks. Bluetooth 5 **extended advertising** allows much more (up to 1,650 bytes, chained across packets). The data is a sequence of **AD structures**:

```text
[length] [AD type] [data …]      length counts the type byte plus the data
```

::figure[An advertising payload decoded: four AD structures, each a length, a type and its data.]{src="./ad-structures.svg" alt="Four coloured rows of hex bytes with their meaning. 02 01 06: flags, LE General Discoverable, no BR/EDR. 03 03 0F 18: complete list of 16-bit UUIDs, Battery Service 0x180F. 09 09 68 77 2D 6C 6F 63 6B 31: complete local name hw-lock1. 07 FF 59 00 03 64 12 01: manufacturer data, company 0x0059 (Nordic), then vendor bytes. A note explains that in each structure the first byte is the length of type plus data and the second the AD type: 01 flags, 03 complete 16-bit UUID list, 09 complete name, FF manufacturer data with the company ID first, little-endian."}

### The AD types you'll meet

| Type | Name | Data | Notes |
| --- | --- | --- | --- |
| `01` | Flags | 1 byte | Bit 1: LE General Discoverable; bit 0: LE Limited Discoverable; bit 2: BR/EDR not supported |
| `02` / `03` | Incomplete / complete list of 16-bit service UUIDs | 2 bytes each, little-endian | Standard services such as 180F (battery) or 180D (heart rate) |
| `06` / `07` | Incomplete / complete list of 128-bit service UUIDs | 16 bytes each | Vendor services |
| `08` / `09` | Shortened / complete local name | Text | Often the model, sometimes a serial number or the owner's name |
| `0A` | TX power level | 1 signed byte (dBm) | Lets a receiver estimate distance |
| `16` | Service data, 16-bit UUID | UUID, then data | Eddystone (FEAA), Exposure Notifications (FD6F), many vendors |
| `19` | Appearance | 2 bytes | Device category: watch, lock, sensor |
| `FF` | Manufacturer specific data | 2-byte company ID (little-endian), then anything | Vendor-defined, and usually the most revealing |

**Company IDs** are assigned by the Bluetooth SIG and are worth knowing: `0x004C` Apple, `0x0006` Microsoft, `0x0059` Nordic Semiconductor, `0x0075` Samsung, `0x00E0` Google. Many devices built on Nordic or other module vendors' SDKs carry the chip vendor's ID rather than their own.

### Worked example

A scanner shows this raw advertisement from a lock you own:

```text
02 01 06 03 03 0F 18 09 09 68 77 2D 6C 6F 63 6B 31 07 FF 59 00 03 64 12 01
```

| Bytes | Length | Type | Meaning |
| --- | --- | --- | --- |
| `02 01 06` | 2 | Flags | LE General Discoverable, BR/EDR not supported |
| `03 03 0F 18` | 3 | Complete 16-bit UUIDs | `180F`: Battery Service |
| `09 09 68 77 …` | 9 | Complete local name | `hw-lock1` |
| `07 FF 59 00 03 64 12 01` | 7 | Manufacturer data | Company `0x0059`, then vendor bytes `03 64 12 01` |

The vendor bytes need context. Watching them change while you use the lock (lock it, unlock it, let the battery drain) usually decodes them quickly. Suppose `64` follows the battery (0x64 = 100%), `12` changes only after firmware updates, and the last byte flips between `01` and `00` as you lock and unlock. Then this lock is announcing to everyone nearby whether it's locked. That's a finding.

## Beacons

Some devices exist only to advertise:

| Format | Structure | Used for |
| --- | --- | --- |
| **iBeacon** | Manufacturer data `4C 00 02 15`, then a 16-byte UUID, 2-byte major, 2-byte minor, 1-byte calibrated TX power | Indoor location, retail |
| **Eddystone** | Service data for UUID `FEAA`: UID, URL, TLM (telemetry) or EID (rotating) frames | Google's open format |
| **Tracker networks** | Vendor formats that phones relay to a cloud | Item trackers |

Beacons are meant to be public, but static IDs let anyone build a map of where they are, and cloning a beacon's advertisement is trivial. Systems that use a beacon's presence for anything important (check-in, unlocking, payment) need more than the advertisement itself.

## Seeing advertisements

| Tool | Platform | Shows |
| --- | --- | --- |
| **nRF Connect** | Android, iOS, desktop | Every advertisement, raw bytes, decoded AD types, RSSI over time |
| `bluetoothctl` then `scan on` | Linux | Addresses, names, manufacturer data |
| `btmon` | Linux | Every HCI event, including raw advertising reports |
| **bleak** (Python) | Linux, macOS, Windows | Scriptable scanning: log advertisements over time |
| A BLE sniffer with Wireshark | Any | Advertisements, scan requests and responses, with timing |

A short bleak script that logs every advertisement from one address, with a timestamp, is the simplest way to decode vendor bytes: change the device's state and watch which bytes follow.

```python
import asyncio
from bleak import BleakScanner

TARGET = "C8:2E:47:11:22:33"   # your own device's address

def seen(device, adv):
    if device.address == TARGET:
        for company, data in adv.manufacturer_data.items():
            print(f"{company:#06x} {data.hex(' ')}  rssi={adv.rssi}")

async def main():
    async with BleakScanner(detection_callback=seen):
        await asyncio.sleep(60)

asyncio.run(main())
```

## What devices give away

| Data | Where | Risk | Better practice |
| --- | --- | --- | --- |
| Owner's name ("Sam's lock") | Local name | Identifies and locates a person | Generic names; let the app show the personal name |
| Serial number or MAC in the name | Local name, manufacturer data | Tracking; sometimes used as a pairing secret | Don't broadcast identifiers that are also secrets |
| Device state (locked, armed, occupied) | Manufacturer or service data | Tells an observer when a home is empty or a door is unlocked | Broadcast only what's needed, or encrypt it for bonded devices |
| Firmware version | Manufacturer data | Helps target known vulnerabilities | Expose it only after connection and authentication |
| A fixed address | Every packet | Tracking | Resolvable private addresses |

## Common mistakes

| Mistake | Consequence | Fix |
| --- | --- | --- |
| Reading only the decoded fields in an app | Missing manufacturer data | Look at raw bytes |
| Forgetting the scan response | Missing half the data | Use active scanning |
| Treating company ID bytes as big-endian | Wrong vendor | Company IDs are little-endian |
| Assuming advertising data is private | Missing an obvious finding | Everyone nearby receives it |

## Going further

- **Bluetooth SIG Assigned Numbers**: AD types, company identifiers, 16-bit UUIDs and appearance values.
- **Core Specification Supplement (CSS)**, Part A: the data types and their formats.
- Scan your own devices and decode each advertisement by hand once.

## Recap

- Advertisements are up to 31 bytes (plus a scan response), or more with extended advertising, and anyone nearby can receive them.
- They're a list of AD structures, each a length, a type and data: flags, service UUIDs, names, TX power, service data and manufacturer data.
- Manufacturer data starts with a little-endian company ID; vendor bytes decode by watching them change.
- Beacons (iBeacon, Eddystone) are public by design and trivially cloned.
- Names, serial numbers, state and firmware versions in advertisements are common privacy and security findings.
