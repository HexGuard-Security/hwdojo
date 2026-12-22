---
title: Why a USB webcam lists the same endpoint twice
summary: Four interface descriptors describe just two interfaces. Read a sample USB configuration to see which settings can run together.
status: draft
cover: ./cover.svg
coverAlt: A USB plug on the left and, on the right, a list of descriptor lines with three of them highlighted, a serial interface, a DFU interface and a vendor interface
related:
  - lesson:usb-ethernet-and-can/usb-basics
  - lesson:usb-ethernet-and-can/usb-attack-surface
  - term:usb-descriptor
  - term:dfu
---
The camera team says its new webcam has two USB interfaces. The test report lists four interface descriptors. The engineer reviewing the report has circled a second copy of endpoint `0x81` in red.

Everyone has counted correctly. The catch is that each row describes **one setting of one interface**. The two rows that mention `0x81` can never be active together.

## Read the configuration first

A [USB descriptor](term:usb-descriptor) is a structured record the device supplies to the host. The device descriptor describes the product as a whole. A configuration descriptor groups the interfaces available in one configuration. The field that settles the team's first question is `bNumInterfaces`.

Here is a condensed, fictional report for a camera with one configuration. The header says `bConfigurationValue = 1` and `bNumInterfaces = 2`. The rows below combine each interface descriptor with the endpoint information that follows it.

| Interface | Setting | Role | Endpoint |
| --- | --- | --- | --- |
| 0 | 0 | Control | 0x82 IN |
| 1 | 0 | Video idle | None |
| 1 | 1 | Video stream | 0x81 IN |
| 1 | 2 | Video stream | 0x81 IN |

The role names come from the camera team's design notes. The team's full report also includes class codes, packet sizes and transfer types. Microsoft's [guide to USB configuration descriptors](https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/usb-configuration-descriptors) shows how the individual records fit together.

## Fold the rows by interface number

Put a finger on the first column. There are two distinct values of `bInterfaceNumber`, 0 and 1. Interface 0 appears once. Interface 1 appears three times, each with a different value of `bAlternateSetting`.

The host selects one setting at a time for each interface. For this camera, that leaves three possible combinations.

- With the camera idle, interface 0 uses setting 0 and interface 1 uses setting 0.
- In the first streaming mode, interface 0 stays on setting 0 and interface 1 moves to setting 1.
- In the second streaming mode, interface 0 still uses setting 0 and interface 1 moves to setting 2.

Both streaming modes can use endpoint `0x81` because they are alternatives. The camera might offer different amounts of bandwidth in each mode. The abbreviated report omits the values needed to compare them. The [USB device layout diagrams](https://learn.microsoft.com/en-us/windows-hardware/drivers/usbcon/usb-device-layout) illustrate this pattern.

## What the address tells you

USB directions use the host's point of view. An **IN** endpoint sends data towards the host. For the endpoints here, the high bit of the address indicates direction and the low four bits give the endpoint number. So `0x81` is endpoint 1 IN and `0x82` is endpoint 2 IN.

The word “None” in the idle row often starts a second argument. How can the host ask for a stream if the interface has no endpoints? USB reserves endpoint zero for the device's default control transfers. The [interface's endpoint count](https://learn.microsoft.com/en-us/windows-hardware/drivers/ddi/usbspec/ns-usbspec-_usb_interface_descriptor) excludes it. The control path remains available while the video stream is idle.

## Can you tell whether the camera was recording?

The table would look the same with a video call in progress or with the camera app closed. It lists the choices the camera advertises. A claim about recording would need evidence of what the application actually did with the frames.

For the review, replace the circled address with a precise description. “Configuration 1 offers two interfaces. Interface 1 has an idle setting and two streaming settings that share an endpoint address. The report does not show which setting was active.”

Now imagine a second firmware release adds a fifth row, interface 1, setting 3. Would you change the interface count? Keep it at two. Update the number of choices for interface 1 to four.
