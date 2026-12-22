---
title: Your first week at the hardware bench
summary: Seven short sessions in your browser, from finding the right LED to explaining a meter reading and repeating a lab.
status: draft
cover: ./cover.svg
coverAlt: A checklist of seven days, with the first four ticked, beside a small router with its case open
related:
  - path:getting-started
  - lesson:getting-started/building-a-safe-lab
  - lesson:getting-started/essential-tools
  - lesson:getting-started/legal-and-ethics
  - lab:blink-serial
---
Suppose a board flashes twice while two lines appear on your screen. Did it send one line per flash? One per change of state? Or did the two events just happen close together?

By the end of the week you’ll have a way to check. Start with a browser and a notebook. The board, meter and serial console in these exercises all run on HWDOJO. Set aside about fifteen minutes a day. Save your notes somewhere you can open beside the lab.

## Day 1 · Draw the board from memory

Open [What hardware hacking is](lesson:getting-started/what-is-hardware-hacking) and select **Explore the board**. Find the USB socket, reset button, main microcontroller, power LED and digital pins. Close the diagram and sketch the outline with the USB socket on the left.

Mark the five parts, then reopen the diagram and make corrections in a different colour. A small, messy drawing will do. You’ll use it again on day four.

## Day 2 · Make the meter give you three answers

Open [Measuring with a multimeter](lesson:getting-started/measuring-with-a-multimeter) and jump to **Measure a voltage divider**. Reset the meter. The supply is 5 V and both resistors are 1 kΩ. The black probe stays at ground.

Move the red probe to each of the three points. Write down each prediction before you press the button. Use the last column to check your answers.

| Red probe | What you’re measuring | Expected |
| --- | --- | --- |
| IN | The whole supply | 5.00 V |
| OUT | The junction of two equal resistors | 2.50 V |
| GND | The same point as the black probe | 0.00 V |

Now you can see how two people can measure the same circuit and get different answers. Include both probe positions whenever you record a voltage.

## Day 3 · Change one resistor

Return the red probe to OUT. Keep the supply at 5 V and change R2 to 2 kΩ. What happened to the reading?

R2 takes two of the three equal shares of resistance in the series circuit. In this ideal simulation it also takes two thirds of the supply voltage. The meter rounds that to **3.33 V**. [SparkFun’s voltage divider guide](https://learn.sparkfun.com/tutorials/voltage-dividers/ideal-voltage-divider) shows the same relationship as an equation.

Keep the resistors as they are and try a 3.3 V supply. If you predicted 2.20 V, explain to yourself why the fraction stayed the same.

## Day 4 · Decide what counts as a blink

Bring back the drawing and open the board diagram again. You marked the power LED on day one. Now find the little light labelled `L` and add it to your drawing. On an Uno R3 this LED corresponds to digital pin 13, as shown in [Arduino’s Blink example](https://docs.arduino.cc/built-in-examples/basics/Blink). Circle `L` so you’ll know which light to count.

For this exercise, one complete cycle runs from the moment the LED turns on until the next time it turns on. There are two changes of state in a cycle. Predict how many serial messages you’ll see over three cycles if the program writes one line each time the LED changes.

## Day 5 · Watch two things at once

Sign in and open [Blink and serial](lab:blink-serial). Let the startup messages pass, then watch the LED and the USB serial console together. Count six changes of state. How many new lines appeared?

If it’s hard to watch both, make a short screen recording of the steady blinking and play it back slowly. Start just before one change and stop just after the sixth. Keep the lab’s answers and any account details out of shared images.

## Day 6 · Repeat the awkward part

Run the same count again. If you get a different result, keep both counts. Look at the beginning and end of the recording. Did you count a line already on the screen? Did the last line arrive just after you stopped?

A recording shows when the browser drew the text. That gives you a useful count, but it can’t tell you the exact delay between a change on the board and the first bit sent on a wire.

## Day 7 · Hand someone your notes

Give a friend the lab link, your drawing and your definition of a cycle. Cover your results. Can they repeat the count without asking which light you meant?

Finish your notebook entry with three lines. Here’s an example for a run in which the counts matched.

- **Setup.** I watched the L LED and the USB serial console after startup.
- **Observation.** Over three cycles I counted six changes and six new lines.
- **Limit.** I could count events on screen. I couldn’t measure the time between them.

That last line gives you a reason to choose your next tool. If the timing matters, take a look at [how a logic analyzer samples a signal](article:choosing-a-logic-analyzer).
