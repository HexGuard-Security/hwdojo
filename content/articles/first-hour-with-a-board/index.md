---
title: How to read a circuit board in an hour
summary: Trace the USB connection on an Arduino Uno R3 to find out which chip runs your code.
status: draft
cover: ./cover.svg
coverAlt: A circuit board seen from above with four areas circled and numbered in the order to look at them, processor, memory, pads and power
related:
  - lesson:pcb-reverse-engineering/reading-a-board
  - lesson:pcb-reverse-engineering/identifying-components
  - lesson:pcb-reverse-engineering/finding-interfaces
  - lesson:pcb-reverse-engineering/from-board-to-attack-plan
  - term:reference-designator
  - term:test-pad
---
The Arduino Uno R3 has two microcontrollers. The small one sits near the USB socket. The long one has a socket of its own. Which one talks to your computer, and which one runs your program?

The numbering can lead you astray. On Arduino’s drawing, `U1` is a voltage regulator. To tell the two processors apart, follow a pair of wires from a connector you recognise.

Set aside an hour. You need a photo, a copy you can draw on and the [Uno R3 documentation](https://docs.arduino.cc/hardware/uno-rev3/). Choose the version with a long, socketed chip. You can do the whole exercise on paper. If you have your own Uno, leave it disconnected.

## The first ten minutes belong to the photo

Place the board with the components facing you and the square USB socket on the left. Take a photo straight down. Hold a light low to one side for a second shot if reflections hide the tiny lettering on the black packages.

Save the original. On a copy, circle the USB socket, the round power jack, the long chip and the smaller square chip nearest the USB socket. Give each circle a number. You now have a way to refer to a part even when you can’t read its name.

If you take a picture of the underside, record how you turned the board over. Flipping it left to right puts the USB connector on the right. A mounting hole near a corner makes a handy second landmark when you line the two views up.

## By minute 25, separate the labels

A board carries several kinds of writing. A [reference designator](term:reference-designator) such as `U3` identifies one position in a particular design. The writing on the component itself can include a part number, date code and batch information. The model and revision identify the board those parts belong to.

Copy the marks exactly, including any characters you can’t read. A question mark in `ATMEGA?28P` leaves room for a better photograph. An autocomplete result in your notebook can send the whole investigation in the wrong direction.

Open the **Board Topology** section of the [Arduino Uno R3 datasheet](https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf). Match the two connectors first. If the positions disagree, check the model and revision before borrowing any more labels from that drawing.

## Follow one connection for twenty minutes

Here’s the question to answer with the [Uno R3 schematic](https://docs.arduino.cc/resources/schematics/A000066-schematics.pdf). When a computer talks to this board over USB, which chip handles USB?

Start at the USB socket, marked `X2` in the drawing. Follow its two data lines, D+ and D−. They lead through small components to `U3`, the ATmega16U2. Arduino uses it as the USB bridge. The long ATmega328P runs the program you upload, called a sketch.

The drawing can split one electrical connection across the page. Look for matching signal names on separate stretches of wire. Try finding both appearances of `M8RXD`. Then find `M8TXD`. They carry serial data between the two controllers. You can now explain why a board sold as an ATmega328P development board has a second processor.

## Leave a map someone else can check

Use the last fifteen minutes to add a sentence beside each circle. Here’s how the four notes could read.

| Part in the photo | What the drawing confirms |
| --- | --- |
| Square socket | X2 carries USB data to the bridge. |
| Round jack | X1 accepts external power. |
| Small square chip near USB | U3 handles USB communication. |
| Long socketed chip | The ATmega328P runs the sketch. |

Keep one open question on the page. For instance, can you tell which sketch is running from these photos? Two identical boards could be running different programs. The photo tells you where to look for the processor. To describe the program’s behaviour, you’ll need a different kind of evidence.

Try the [Blink and serial lab](lab:blink-serial) and watch one program produce two visible effects. See if you can point to the parts involved on your map.
