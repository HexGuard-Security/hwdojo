---
title: Write a hardware finding a vendor can verify
summary: Turn a vague privacy concern into a reproducible report with one test device, a made-up room name and a clear retest.
status: draft
cover: ./cover.svg
coverAlt: Two cards side by side; the left one has a vague title and a single line, the right one has a specific title, a severity label and numbered steps
related:
  - lesson:assessing-a-device/writing-the-report
  - lesson:assessing-a-device/coordinated-disclosure
  - term:coordinated-disclosure
  - term:threat-model
---
> The sensor leaks private information. Please fix the firmware.

Imagine receiving that message on a Monday morning. You make three sensors, each with a display, a phone app and a support tool. Which team should you call?

Now change the subject line.

> Classroom sensor B2 includes the room name in support exports when “Remove location details” is on.

The engineer responsible for the export has a place to start. The person answering support requests has a reason to care. And the reporter has made a claim someone can check.

## Give the reader a promise to test

This example uses a fictional classroom sensor, a made-up setting and synthetic data. The sensor shows temperature and humidity on a small screen. Its owner can name a room in the companion app and export a diagnostic file for support. The export screen promises that selecting **Remove location details** will omit the room name from the file.

That last sentence matters. Without it, the two teams might spend a week discussing which fields belong in a support file. With it, they can agree on what the user was told.

## Write the report in a page

**Product and scope.** Classroom sensor, hardware revision B2, firmware 2.4.1, companion app 3.8.0. I tested one unit in my own training setup. I haven’t checked other revisions.

**Expected result.** The room name is absent from a support export when I select **Remove location details**.

**Observed result.** The preview hides the room name. The file I save still contains `Room = PAPER-KITE-27`. I used that invented label so I could share the relevant line without revealing a person’s location.

**How to repeat the observation**

1. Assign the test sensor the room name `PAPER-KITE-27` in the app.
2. Create a support export with **Remove location details** off. Save it locally as `A.txt`.
3. Turn the setting on. Leave the sensor and room name unchanged. Create a fresh export and save it as `B.txt`.
4. Compare the preview and saved file for each run. Record whether the test name appears in each.

| Export | Name in preview | Name in saved file |
| --- | --- | --- |
| A · setting off | Yes | Yes |
| B · setting on | No | Yes |

**Impact.** An owner who trusts the preview and sends file B to support also sends the room name. In a school, a room label might identify a particular class or a counselling office. I kept both files local. Whether the app sends any data automatically remains untested.

**Evidence.** I’ve included a cropped image of the setting and two short excerpts showing the same field. The excerpts contain only the invented room label. I can repeat the comparison on a candidate build.

## Explain why you kept file A

File A is the control. It shows that the sensor saved the room name and that it reached the export. Otherwise, a blank field in file B might simply mean that the app never received the name.

The two previews also tell the team something useful. The setting changes what the owner sees. The saved file behaves differently. That narrows the next conversation without guessing which line of code is responsible. It’s worth leaving “firmware bug” out of the title until someone has established where the file is built.

## Tell the team how you’ll check a fix

Choose a new marker, such as `BLUE-FINCH-83`, and repeat both exports on the proposed build. A fresh marker helps catch a stale export. In this fictional product, the name should appear in both places for A and in neither place for B. If it vanishes from A too, find out whether the feature changed or the control failed.

Send the report through the vendor’s published reporting channel. Use their form when they provide one, and share the smallest amount of evidence that makes the observation clear. [Microsoft’s report guidance](https://www.microsoft.com/en-us/msrc/requirements-for-complete-vulnerability-reports) is one example of what a vendor asks for. [CERT/CC explains its coordination role](https://www.kb.cert.org/vuls/report/) when reaching a vendor proves difficult.

Before sending, read the report once as the person who will retest it. Can you tell what to change, what to hold steady and exactly what you expect to see?
