---
title: Over-the-air updates
summary: How devices update their firmware over the network, the checks a safe update needs (authenticity, rollback protection, recovery), and how to test them on your own device.
minutes: 10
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

## Recap

- Updates fix vulnerabilities and are also the most powerful thing to abuse.
- A safe update is signed by the vendor and checked on the device, ideally by the bootloader too.
- Rollback protection stops old signed images; dual slots survive power cuts; encryption doesn't replace signing.
- Test with modified, self-signed, old and truncated images served from your own network.
