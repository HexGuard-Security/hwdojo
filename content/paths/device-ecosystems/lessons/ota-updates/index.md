---
title: Over-the-air updates
summary: How devices update their firmware over the network, the checks a safe update needs (authenticity, rollback protection, recovery), and how to test them on your own device.
minutes: 15
status: draft
---
## Why updates matter twice

Updates are how a vendor fixes vulnerabilities after a product ships, so a device that can't be updated stays vulnerable for life. They're also the most powerful feature to abuse: anyone who can make a device accept their firmware owns it completely, and for a whole fleet at once if the weakness is in the cloud.

## How an update usually flows

1. The device asks an update server whether there's a new version (or the cloud tells it).
2. It downloads an image over HTTPS, MQTT or BLE (through the app).
3. It writes the image to a spare area of flash: a second slot or a download partition.
4. It checks the image, marks it to boot, and restarts.
5. The bootloader starts the new image, and if it fails to come up properly, falls back to the old one.

## The checks that matter

- **Authenticity.** The image must carry a **signature** made with the vendor's private key, checked on the device with the matching public key. A checksum or CRC proves only that the download wasn't corrupted, not who made it. HTTPS alone protects the download but not the image itself: a compromised server or a device with broken TLS still installs whatever it gets.
- **Where it's checked.** The bootloader should verify the image too, not just the update code, or anyone who can write flash (over a debug port, say) bypasses the check. That's [Secure boot](lesson:embedded-security/secure-boot).
- **Rollback protection.** An attacker who can't make a new image may install an old, genuine, signed one with a known vulnerability. A version counter stored in fuses or protected storage, checked before booting, prevents downgrades.
- **Recovery.** A power cut mid-update shouldn't brick the device; dual slots and a fallback handle that.
- **Encryption** of the image, optionally, to keep its contents private. Encryption is not authentication: an encrypted but unsigned image can still be swapped.

## Common failures

- No signature, only a checksum or a hash downloaded alongside the image.
- A signature checked by the app, not the device.
- Update URLs over plain HTTP.
- Signing keys found in the firmware or the app (a private key that should never have left the vendor).
- No rollback protection, so old vulnerable versions install happily.
- Update images that unpack with full paths, overwriting files outside the update area.

## Testing your own device

Capture an update on your network to learn the URL and format. Then, serving the image yourself, try: a modified image with the checksum fixed, an image signed with your own key, an older genuine version, and an image cut short. Note what the device accepts at each step, and watch the serial console while it does.

## Try it on the Bench

[Find what the update fixed](lab:find-the-fix) shows what missing rollback protection costs: an updated door lock that can be switched back to its older, vulnerable firmware.

## Update designs compared

| Design | How it works | Survives a failed update? | Typical |
| --- | --- | --- | --- |
| Single slot, in place | New image overwrites the old one | No: a power cut can brick it | Very small or old devices |
| A/B (dual slot) | New image written to the inactive slot; boot switches after it's verified | Yes: fall back to the old slot | Many microcontroller and Linux devices |
| Recovery partition | A small recovery system installs the update | Usually | Routers, Android-style devices |
| Bootloader-managed (e.g. MCUboot) | The bootloader verifies and swaps or copies images | Yes, with test-and-confirm | Microcontrollers |

Standards and projects worth knowing: **MCUboot** (a secure bootloader for microcontrollers), **SWUpdate** and **RAUC** (update frameworks for embedded Linux), **Mender** and **Uptane** (secure update systems; Uptane was designed for vehicles and protects against compromised servers).

## A worked example: testing your own camera's updates

1. **Capture an update** on your network: the camera fetches `https://fw.vendor-cloud.example/cam/2.3.1.bin` and a JSON manifest with a SHA-256.
2. **Look at the image:** a 64-byte header, then a SquashFS. No signature block and no certificate: the only integrity check is the hash, which comes from the same server.
3. **Serve a modified image** from a machine on your network (changing one string in a harmless file, recomputing the hash in your own manifest). If the camera verifies TLS, it won't fetch from you; if it doesn't, it installs your image.
4. **Serve the previous version** with its correct hash. If it installs, there's no rollback protection.
5. **Cut the download short** and watch the console: does it recover, or fail to boot?

Each step is a line in the report. A camera that installs the modified image has no update authenticity at all.

## What good looks like

- Images **signed offline** and verified on the device, ideally by the bootloader at every boot.
- **Rollback protection** with a version counter.
- **A/B slots** or another design that survives power loss.
- **Delta and full updates** both verified the same way.
- A **manifest** that's signed too, so version and metadata can't be faked.

## Recap

- Updates fix vulnerabilities and are also the most powerful thing to abuse.
- A safe update is signed by the vendor and checked on the device, ideally by the bootloader too.
- Rollback protection stops old signed images; dual slots survive power cuts; encryption doesn't replace signing.
- Test with modified, self-signed, old and truncated images served from your own network.
- Single-slot, A/B, recovery and bootloader-managed designs differ in how they survive failures; MCUboot, SWUpdate, RAUC and Uptane are standard tools.
- Test your own device with captured, modified, older and truncated images.
