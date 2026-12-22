---
title: What did the smart plug send at switch-off?
summary: A smart plug logs a click, a cloud sync and an update check. Work out which records support a claim about your data.
status: draft
cover: ./cover.svg
coverAlt: A smart plug connected to a laptop acting as its Wi-Fi access point, with arrows from the laptop to three cloud hostnames, one marked as plain text
related:
  - lesson:device-ecosystems/how-connected-devices-fit-together
  - lesson:smart-home-radios/tls-on-small-devices
  - lesson:device-ecosystems/mqtt-and-device-clouds
  - term:tls
  - term:mqtt
---
At 22:14 someone presses the button on a smart plug. The desk lamp goes dark. A second later the plug's activity report shows a cloud connection.

Did the service learn when the lamp went off? Did it also get the room name or the amount of electricity the lamp used? Those sound like versions of the same question. They require different evidence.

## A minute in the life of a smart plug

The following records come from a fictional plug and its companion app. All times are in UTC. The owner has enabled remote control and switched off optional usage analytics.

```
22:13:58  DNS query    updates.plug.example
22:14:00  Button       relay OFF
22:14:01  TLS session  sync.plug.example
22:14:02  App          Desk lamp OFF
22:14:32  Device       update check complete
```

The first line records a request to look up a name. A [DNS query](https://www.rfc-editor.org/rfc/rfc1034.html) can be part of preparing a connection. By itself, that line leaves open whether any connection followed. Even the name `updates` is a hint about the service's purpose.

The second line records a local event. The relay is the switch inside the plug. The name “Desk lamp” appears only on the app's screen. The app might keep that label on the phone and look it up every time it displays a change.

Then there's the [TLS](term:tls) session. TLS protects the contents of a connection between its endpoints. A record of the connection can still reveal timing and sizes. The [TLS 1.3 specification](https://www.rfc-editor.org/rfc/rfc8446.html#section-1) explains why an observer can see lengths even when the contents are confidential. A count of bytes would tell us very little about the fields inside.

So far, the timeline supports the claim that a connection followed the button press. We still need an account of what reached the service.

## What the service recorded

The owner requests an export from the account's activity history. The service describes this file as a list of the state changes it received. Here is the matching entry, with a made-up device identifier.

```
received_utc  22:14:01
device        plug-7
event         state_changed
on            false
```

Now we can say the service recorded an off event associated with this plug at that time. A single on/off value can keep a second phone's controls in sync. For a real example of how a smart home platform models that field, see the [Google Home OnOff schema](https://developers.home.google.com/cloud-to-cloud/traits/onoff).

The export has no lamp label, power reading or reason for the change. All three fields could be absent from the service, filtered out of this export or recorded elsewhere. There is also no evidence about how long the service keeps its history.

## What would change your privacy decision?

Suppose you're choosing a plug for a lamp in a shared workshop. People want to check whether they left it on. They have little reason to keep a permanent record of the hours someone worked late. A history of switch events might suggest a routine, although a timer or a remote user could produce exactly the same pattern.

For this workshop, keep three entries in the product review.

| Data | Evidence | Open question |
| --- | --- | --- |
| Current state | App shows off | Can this work locally? |
| Past events | Time and device ID in export | How long are events kept? |
| Lamp label | Visible on phone | Is the label ever synced? |

The analytics setting deserves its own line in the review. The owner switched off optional analytics and kept remote control enabled. The history entry alone cannot tell us whether anyone used it for analytics.

## Ask for the smallest useful history

A specific product request follows from the workshop's needs. “Can the service keep the latest switch state for remote control and discard the previous events? If we delete the history, when do those events disappear from the account export?”

That question gives the product team a decision it can explain and the owner a result they can check. It also answers the original puzzle with the right degree of confidence. The service recorded an off event one second after the button press. The export gives us no basis for saying it knew which lamp was attached.
