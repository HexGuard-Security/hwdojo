---
title: Is secure boot on for these tablets?
summary: Three tablets share the same spec sheet. Read their Android Verified Boot reports and decide which ones meet a fleet policy.
status: draft
cover: ./cover.svg
coverAlt: A boot chain drawn as three boxes, Boot ROM, bootloader and application, joined by arrows labelled verify, with a question mark over the first arrow
related:
  - lesson:embedded-security/secure-boot
  - lesson:embedded-security/debug-lockdown
  - term:secure-boot
  - term:efuse
  - term:readout-protection
---
A school orders thirty Android tablets. The purchase order requires each one to start with software approved by the manufacturer. The supplier returns a spreadsheet with thirty identical green ticks under “Secure boot supported”.

The IT team needs to know **which tablets actually started with the approved software**.

Three sample records show why that question belongs to the individual tablet. The records and the school's policy are fictional. The descriptions of Android Verified Boot use the Android Open Source Project's documentation.

## What the spec sheet covers

[Secure boot](term:secure-boot) lets a device check whether startup software is authorised before handing control to it. The important detail for the school is who gets to authorise the software.

On Android, a hardware-protected starting point establishes which software the device trusts. Verification continues through the bootloader and the operating system partitions covered by [Android Verified Boot](https://source.android.com/docs/security/features/verifiedboot). Each stage relies on checks made earlier in the startup process.

The model's spec sheet tells us the design supports this feature. The school also needs evidence of the state of each unit and the software release it ran.

## Three records from the same delivery

The school uses a fleet service that checks hardware-backed reports on a separate server. For the exercise, assume the service has validated each report and matched it to the correct tablet at enrolment. Two fields come from the Android [key attestation record](https://source.android.com/docs/security/features/keystore/attestation). The release number comes from the school's inventory.

| Tablet | Device locked | Verified Boot state | Release |
| --- | --- | --- | --- |
| Library 01 | Yes | Verified | 24.6 |
| Library 02 | Yes | SelfSigned | 24.6 |
| Library 03 | Yes | Verified | 24.3 |

The lock here refers to the bootloader. A screen PIN controls who can use the tablet.

Android calls the first state `Verified` or green. The system reports a chain of trust rooted in the manufacturer's embedded authority. In the `SelfSigned` or yellow state, the device uses a user-configured trust root. Both can appear on locked devices. The [Android boot flow guide](https://source.android.com/docs/security/features/verifiedboot/boot-flow) explains the colour labels.

## Which devices go into the classroom?

The school requires a locked bootloader, the manufacturer's trust root and release 24.6. Apply those requirements to the three rows before reading on.

**Library 01** meets all three requirements at enrolment. Its record belongs with the inventory entry and the time the service checked it.

**Library 02** has the approved release number and a locked bootloader. A custom trust root might be deliberate on a developer's tablet. The school requires the manufacturer's authority, so this unit goes back to the supplier for clarification. The report gives no reason to claim someone tampered with it.

**Library 03** passes the trust requirement and runs an earlier release. The school can request the approved update and a fresh report before issuing it. A verified build can be older than the one an organisation wants to deploy.

## An older release raises a separate question

Rollback protection is a policy about the oldest versions a device will accept. Android's [description of rollback protection](https://source.android.com/docs/security/features/verifiedboot/verified-boot) explains how the platform keeps track of acceptable versions. The school's release list is its own operational decision. A tablet still on 24.3 might simply have been sitting in a warehouse since it was built.

None of the three records gives a history of earlier installations. A review should leave that history open unless the supplier provides it.

## A record worth keeping

A screenshot of a green badge omits the identity of the tablet, the time of the check and the source of the result. Android's [attestation guidance](https://developer.android.com/privacy-and-security/security-key-attestation) recommends verifying the evidence on a trusted server separate from the device.

For each unit, keep the inventory ID, report time, source, boot state, release and decision together. The school can now give the supplier a precise answer. One sampled tablet met the policy, one used a different trust root and one needed a newer release. The other twenty-seven still need their own records.
