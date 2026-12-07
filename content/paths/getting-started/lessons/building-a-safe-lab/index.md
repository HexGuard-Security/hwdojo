---
title: Building a safe lab
summary: Lay out a small hardware bench that protects you, your targets and your home network, and know which hazards to treat with respect.
minutes: 5
status: published
---
## You do not need a laboratory

A hardware hacking bench can be a corner of a desk. What matters is that it lets you work carefully: enough room to lay out a board and its screws, good light, a way to power targets safely, and habits that keep you and your equipment out of trouble. This Lesson covers the space and the safety. The next Lessons cover the tools that go on it.

## Lay out the space

A bench about a metre and a half to two metres wide is comfortable, but smaller works if you keep it tidy. Group it into zones so tools have a home and parts do not get lost.

::figure[A bench in zones: measurement on one side, the computer on the other, and the work area clear in the middle.]{src="./bench-layout.svg" alt="A bench seen from above. Along the back: a lamp and magnifier on the left, a fume extractor on the right. In the middle row: Measurement (multimeter, logic analyzer, bench power supply) on the left; the Work area (ESD mat, the target board, parts tray) highlighted in the centre; Computer (serial terminal, notes and photos) on the right. Along the front: the iron in its stand, and screws in labelled cups."}

**Light.** Good, even light is the cheapest upgrade you can make. Chip markings are tiny and often laser-etched in grey on black. An adjustable lamp plus a magnifier, a loupe, or an inexpensive USB microscope will let you read them.

**A clear work area.** Keep the centre of the bench empty apart from the target. Use small cups or a magnetic tray for screws, and photograph each layer as you take a device apart. Reassembly is far easier when you can see where everything came from.

**Storage.** Small labelled boxes for components, cables and adapters save more time than any tool. You will own a lot of nearly identical USB cables and jumper wires.

## Static electricity

You can carry enough static charge to damage a chip without ever feeling a spark. Most boards survive careless handling most of the time, which is exactly why the damage is confusing: a part may fail hours later, or behave strangely without failing outright.

Basic protection is inexpensive:

- An **anti-static mat** on the work area, connected to ground.
- A **wrist strap** connected to the mat or a ground point. Proper straps include a resistor of about one megohm in the cord, so a fault does not send dangerous current through you. Do not replace the strap with a bare wire.
- Keep boards in **anti-static bags** when they are not on the mat, and touch a grounded point before picking one up.

## Power: the hazard that matters most

Almost everything on hwdojo runs at a few volts: 5 V, 3.3 V or 1.8 V. At those levels the danger is to the hardware, not to you. Mains voltage is different and can kill.

:::warning
Never work on a board while it is plugged into the wall. Large capacitors in power supplies can hold a dangerous charge for some time after unplugging, so don't touch the high-voltage side at all.
:::

**Avoid mains-powered internals as a beginner.** Many devices have a mains power stage on the same board as the logic. Prefer targets powered from a separate low-voltage adapter or USB, and power the logic side from your own supply where you can.

**Use a current-limited bench power supply.** A bench supply lets you set both voltage and a current limit. Set the limit only a little above what the board should draw. If you wire something wrong or a short appears, the supply limits the current instead of letting a part overheat. Watching the current reading also tells you a lot: a board that suddenly draws far more than usual has a problem.

**Respect lithium batteries.** Many devices contain lithium-ion or lithium-polymer cells. Shorting, puncturing, crushing or overcharging one can make it overheat and catch fire. Disconnect batteries before working on a board, never pierce a swollen cell, and keep a metal tin or other non-flammable container nearby for a damaged one.

## Heat, fumes and sharp things

**Soldering irons** run hot enough to burn skin instantly and to start a fire on paper. Always return the iron to its stand, and turn it off when you leave the bench.

**Fumes.** The smoke from soldering is mostly burning flux, and it irritates the eyes and lungs. Work with airflow away from your face, ideally a small fume extractor with a filter. If you use leaded solder, wash your hands after a session and keep food and drink off the bench. The lead risk comes from your hands, not the smoke.

**Eye protection.** Wear safety glasses when clipping component leads, which can fly across the room, and when working with springs, prying open cases or using chemicals.

**Cleaning chemicals.** Isopropyl alcohol is the standard cleaner for removing flux. It is flammable, so keep it away from the iron and use it in a ventilated space.

## Isolate devices from your network

The devices you study are, by definition, devices you do not trust. Many will try to contact cloud services the moment they get a connection, and some are simply insecure.

Do not connect a target to your main home network. Give it its own space: a spare router used only for the lab, a separate guest network, or a separate VLAN if your router supports one. That way, a compromised camera cannot reach your laptop, and you can watch exactly what the device sends.

## Keep a lab notebook

Start a notebook, paper or digital, on day one. For each device, record the model, where it came from, photos of every side of the board, pin measurements, settings that worked and settings that did not. It feels slow at first. It pays off the first time you return to a project after a month, or need to show what you did.

## What it costs

A capable beginner's bench costs in the low hundreds of US dollars: a decent multimeter, a temperature-controlled iron, a USB serial adapter, a small logic analyzer and hand tools. Professional instruments run into the thousands, but you will not need those for a long time. Buy versatile tools first and specialised ones only when a project calls for them.

You need none of this for hwdojo's Labs, which run on the Bench in your browser. A real bench matters when you move on to real devices.

## Hazards at a glance

| Hazard | Where you meet it | Precaution |
| --- | --- | --- |
| Mains voltage | Inside anything that plugs into the wall: smart plugs, chargers, appliances | Don't open mains-powered devices while connected; work on the low-voltage board from a bench supply; leave mains repair to qualified people |
| Stored charge | Large capacitors in power supplies, camera flashes | Wait, then measure before touching; discharge through a resistor |
| Lithium batteries | Phones, wearables, power banks | Disconnect before working; never puncture, short or overheat; a fire-safe container for damaged cells |
| Heat | Soldering irons, hot air, heated parts | A stand for the iron; switch off when you leave; mind where cords run |
| Fumes | Flux smoke, burning plastic | Extraction or ventilation; don't lean over the joint |
| Lead | Older solder, some boards | Wash hands; no food at the bench |
| Static | Your body, carpets, plastic | Wrist strap and mat when handling bare boards |
| Sharp edges and springs | Cases, shields, clips | Eye protection when prying; work slowly |
| Radio transmissions | SDRs and other transmitters | Receive by default; transmit only where licensed and into a dummy load or shielded box when testing |

## A starter bench, costed

| Item | Rough cost tier | Why |
| --- | --- | --- |
| Anti-static mat and wrist strap | Low | Protects boards you can't replace |
| Bench power supply with current limit | Medium | Powers boards safely; the current display shows activity |
| Good light and a magnifier or USB microscope | Low to medium | Reading markings and fine pitch work |
| Fume extractor or fan with filter | Low | Soldering safely |
| Fire-safe container for batteries | Low | Damaged lithium cells |
| Labelled boxes and bags | Low | Keeping parts and evidence organised |

## Recap

- A safe bench needs good light, a clear work area, organised storage and ESD protection.
- Treat mains voltage and lithium batteries as real hazards. Beginners should stay on the low-voltage side.
- A current-limited bench supply protects boards from wiring mistakes and shorts.
- Keep targets off your main network, and record everything in a lab notebook from the start.
- Know the hazards (mains, stored charge, lithium, heat, fumes, lead, static, radio) and the precaution for each.
