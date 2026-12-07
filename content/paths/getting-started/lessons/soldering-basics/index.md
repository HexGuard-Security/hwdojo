---
title: Soldering basics
summary: Make reliable solder joints on through-hole pads, recognise bad joints, clear filled holes, and solder a header onto a debug port safely.
minutes: 6
status: published
---
:::note
This Lesson is optional. Every Lab on hwdojo runs on the emulated Bench, where you clip Tools straight onto pads. Read it before you work on real hardware.
:::

## Why a hacker needs to solder

Debug ports on shipped products are rarely ready to use. You will find a row of bare pads, or holes filled with solder, where a header was never fitted. Probe clips slip off pads like these. A few minutes with an iron gives you a solid header that your adapter and analyzer can clip onto for hours. Soldering also lets you attach thin wires to test points and, later, remove chips to read them.

This Lesson covers the core skill: making a good joint on a through-hole pad. Surface-mount rework with hot air builds on it in later Paths.

## How a joint works

Solder is a metal alloy with a low melting point. When a pad and a component lead are both hot enough, molten solder flows over them and bonds to both metals as it cools. The joint is both an electrical connection and a mechanical one.

Two kinds of solder are common:

- **Tin-lead solder**, often 63/37 or 60/40. The 63/37 alloy melts at about 183 °C and goes from liquid to solid in one step, which makes it forgiving. It contains lead, so handle it with care.
- **Lead-free solder**, often a tin-silver-copper alloy that melts at around 217 to 220 °C. It is required in many manufactured products and needs a hotter iron. Its joints look duller even when they are good.

**Flux** is what makes solder flow. Metal surfaces carry a thin layer of oxide that molten solder will not wet. Flux cleans that oxide away as it heats. Most solder wire has flux inside it, but adding a little extra liquid or gel flux to old or tricky joints helps a great deal.

## The iron

Use a **temperature-controlled** iron. A cheap fixed-temperature iron either runs too hot and burns flux and pads, or too cold and makes weak joints.

Many people work at roughly 320 to 350 °C with tin-lead solder and somewhat hotter for lead-free, adjusting for the job. A large ground pad soaks up heat and needs more temperature or a bigger tip than a small signal pad. When in doubt, start with the solder maker's recommendation.

**Tinning the tip** keeps it working. A clean tip coated in a thin layer of fresh solder transfers heat well. A dry, black, oxidised tip barely transfers heat at all. Wipe the tip clean on brass wool or a damp sponge, then add a touch of solder. Do this before each joint and before putting the iron down.

## Making a joint, step by step

1. **Prepare.** Clean the pad if it is dirty, insert the lead or header pin, and support the board so nothing moves.
2. **Heat both parts.** Touch the tip so it contacts both the pad and the pin at the same time. A tiny blob of solder on the tip helps heat flow.
3. **Feed the solder into the joint**, not onto the iron. Touch the wire to the pad and pin on the side opposite the tip. If the parts are hot enough, the solder melts and flows around the pin.
4. **Remove the solder, then the iron.** Once the solder has wrapped the pin and filled the pad, pull the wire away, then lift the iron a moment later.
5. **Do not move anything** until the joint has cooled and set, a second or two.

The whole joint usually takes two to four seconds of heat. If it takes much longer, the iron is too cool or the tip too small for the pad.

## Good and bad joints

::figure[A good joint, a cold joint and a bridge, seen from the side.]{src="./solder-joints.svg" alt="Three side views of a pin through a board. Good: solder forms a smooth concave cone from the pad up the pin. Cold joint: solder sits as a lumpy ball on the pin and does not wet the pad. Bridge: one blob of solder joins two neighbouring pins."}

- **Good:** a smooth, concave cone that wets both the pad and the pin. Tin-lead joints are shiny. Lead-free ones are satin or matt.
- **Cold joint:** a lumpy ball sitting on the pad, or a grainy surface. The pad was not hot enough, or the joint moved while cooling. It may conduct now and fail later. Reheat with a little flux.
- **Bridge:** solder connecting two neighbouring pins. On a header it can short a data line to ground or power. Remove it with desoldering braid, or drag a clean, fluxed tip between the pins.
- **Too little solder:** the pad is not fully covered. Add a little more.

## Clearing filled holes

Factory boards often have their unused header holes filled with solder. You need them open before you can insert pins.

- **Desoldering braid** (also called wick) is fine copper mesh. Lay it over the hole, press the iron on top, and the melted solder soaks into the braid. Add flux to the braid for faster results, and cut off the used end each time.
- **A solder sucker** is a spring-loaded vacuum pump. Melt the solder, place the nozzle over the hole, and trigger it.

Keep heat time short. Pads on cheap boards can lift off if you heat them for too long or pull on them while hot.

## Worked example: a header on a UART port

You have identified a four-pad UART port. To fit a header:

1. **Clear** the four holes with braid or a sucker.
2. **Insert** a four-pin header from the component side.
3. **Tack one pin** on the far side. Check that the header sits straight and flat. If not, reheat that one joint and adjust.
4. **Solder the other three**, then go back and finish the tacked pin properly.
5. **Inspect** under magnification for bridges, then clean off the flux with isopropyl alcohol and a brush.
6. **Check continuity** between neighbouring pins with the board unpowered. There should be no beep except where you expect one.

Now your adapter's clips have something solid to hold.

## Safety at the iron

- The tip is hot enough to burn instantly. Always return the iron to its stand and never catch a falling iron.
- Work with ventilation or a fume extractor. Flux smoke irritates the lungs.
- Wear safety glasses. Solder can spit, and clipped leads can fly.
- With leaded solder, wash your hands after working and keep food off the bench.
- Switch the iron off when you leave.

Practise on scrap boards before you work on anything you care about. Old electronics are full of pads to practise on.

## Settings and supplies

| Item | Typical choice | Notes |
| --- | --- | --- |
| Lead-free solder (SAC305) | Iron at about 350 °C | Melts at about 217 °C; needs more heat and flux |
| Leaded solder (63/37) | Iron at about 320 °C | Melts at 183 °C; flows easily; wash hands after |
| Low-melt solder (bismuth alloys) | About 200 °C | For removing parts gently by mixing with existing solder |
| Flux | No-clean flux pen or gel | Makes solder flow; clean residue with isopropyl alcohol |
| Desoldering braid | 1.5–2.5 mm wide | Removing solder from pads |
| Tips | Chisel (2 mm) for most work; fine conical for tiny pads | A clean, tinned tip matters more than its shape |

Raise the temperature for large ground pads and connectors, which draw heat away; lower it for small parts that could be damaged.

## Recap

- Heat the pad and the pin together, feed solder into the joint, then remove the solder before the iron.
- Flux removes oxide so solder can flow. A clean, tinned tip transfers heat well.
- Recognise good joints, cold joints and bridges, and fix bad ones with reheating, flux or braid.
- Clear filled holes with braid or a sucker, tack one header pin first, and check for shorts before powering up.
- Set the iron for your solder (about 350 °C lead-free, 320 °C leaded), use flux, and keep the tip clean and tinned.
