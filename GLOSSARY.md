# hwdojo

hwdojo, the Hardware Hacker's Workbench, teaches hardware hacking through structured paths of reading and hands-on emulated labs.

## People

**Account**:
The signed-in identity of a person aged 18 or over on hwdojo; roles are attached to it. One per verified email, however the person signs in. An Admin may disable an Account (it can't sign in; its data is kept and any Pass keeps running); only its owner can delete it.
_Avoid_: User, profile

**Visitor**:
A person browsing hwdojo without signing in. Can read, but nothing they do is recorded.
_Avoid_: Guest, anonymous user

**Learner**:
An Account using hwdojo to learn.
_Avoid_: Student, user, customer

**Admin**:
A role on an Account that can manage the platform and other Accounts.

**Admin action**:
A change an Admin makes to an Account: a Grant or its revoke, disabling or enabling it, or changing its roles. Always recorded with who, when and why; the record is never edited or deleted.
_Avoid_: Audit entry, moderation

**Reviewer**:
A role on an Account that can preview Draft content on staging. Previewing is not approving: publishing is the author's act.

## HW101 (hw101.me)

**Member**:
An Account that joined HW101, the community at hw101.me, by choosing a Handle and accepting HW101's Code of Conduct. Joining doesn't accept HWDOJO's Terms; leaving HW101 keeps the Account.
_Avoid_: User, Learner (on hw101.me)

**Handle**:
A Member's public name in `/u/<handle>`: 3–24 of a–z, 0–9, `_` and `-`, lowercase, never an email. Set on joining and not changed.
_Avoid_: Username

**Profile**:
A Member's public page on hw101.me: display name, Handle, bio and links. Never the email. (An Account itself has no profile.)

**Category**:
One of the HW101 forum's six fixed sections (Start here, Badges & villages, Teardowns & projects, Help, Talks & write-ups, Off topic). Changed only in code.

**Thread**:
A conversation in a Category: a title and an opening Post, then replies in time order.

**Post**:
A Member's Markdown in a Thread, with up to 4 images. Its author can edit it for 24 hours and delete it; a Moderator can hide it. When its author leaves HW101 it stays in place with its text and images removed.
_Avoid_: Comment, message

**Report**:
A Member telling the Moderators a Post breaks the Code of Conduct: a reason (spam, abuse, off-topic, unsafe, other) and an optional note.

**Moderator**:
A role on an Account that looks after the HW101 forum from the admin's Community section: hides Posts, locks and moves Threads, suspends Members. Sees nothing else in the admin.

**Village badge**:
A Moderator's mark that a Member attended, crewed or won at a village HW101 ran. On their Profile and by their name on Posts.
_Avoid_: Award, achievement

**Forum digest**:
The weekly email of new Threads, for Members who turned it on.
_Avoid_: Newsletter, Campaign (that is hwdojo's product news)

**Suspension**:
A Member barred from posting and reporting on the forum for 1, 7 or 30 days, or until lifted. Their Account, and everything on hwdojo, is unaffected.
_Avoid_: Ban (that is disabling the Account)

## Learning

**Certification**:
CHH, Certified Hardware Hacker: hwdojo's one certification. Every Path counts towards it; there are no separate tiers.
_Avoid_: Level, tier, grade, track

**Path**:
An ordered sequence of Modules that takes a Learner from one capability to another. The order of Paths, Modules and Items is a suggestion, never a gate: everything is open from the start, and only a Paid Lab's Bench locks.
_Avoid_: Course, track, curriculum

**Module**:
A named, ordered group of Items within a Path.
_Avoid_: Section, chapter, unit

**Item**:
One entry in a Module: either a Lesson or a Lab. May be marked optional; otherwise it is required.
_Avoid_: Step (that's inside a Lab), entry

**Lesson**:
An Item of reading material belonging to exactly one Path, optionally ending in a Checkpoint.
_Avoid_: Article, page, chapter

**Checkpoint**:
A short set of questions at the end of a Lesson that the Learner must pass.
_Avoid_: Quiz, test, exam

## Labs

**Lab**:
A hands-on exercise on a Bench, made of ordered Steps and ending in a Flag. Stands on its own and may appear as an Item in several Paths.
_Avoid_: Exercise, challenge, module

**Bench**:
The emulated workbench a Lab runs on: exactly one target board running its real firmware, and the Learner's tools (probes, adapters, consoles). Starts fresh on every visit and can be reset at any time; anything it produces (such as a flash dump) can be downloaded.
_Avoid_: Simulator, sandbox, playground

**Board**:
A kind of emulated target hardware a Bench can hold, with the pads and connectors the Learner's tools can attach to. Defined once by the platform; each Lab names the Board it runs on and the tools it offers.
_Avoid_: Device, target, chip

**Tool**:
An emulated instrument the Learner attaches to a Board's pads to observe or drive it, such as a UART adapter, logic analyzer, multimeter or SWD probe. Provided by the platform; a Lab chooses which Tools its Bench offers.
_Avoid_: Instrument, widget, panel

**Step**:
One guided task within a Lab, with free hints and a Check. Steps guide the Learner but never gate the Flag.
_Avoid_: Task, stage, item

**Check**:
The condition on the Bench's state that marks a Step as met.
_Avoid_: Validator, test

**Flag**:
The secret a Learner recovers from the Bench and submits to prove a Lab is complete. One per Lab, and different for every Learner, so a Flag only ever completes the Lab for the Learner it was made for. It proves completion; it never grants access to anything.
_Avoid_: Answer, code, token

**Sharing event**:
A record that a Learner submitted a Flag that belongs to another Learner. To the submitter it looks like any wrong Flag; Admins can see it and decide what to do.
_Avoid_: Cheat, violation, strike

## Content lifecycle

**Draft**:
Content (a Path, Lesson or Lab) being written. Visible only on staging, to Reviewers and Admins; never present in production.
_Avoid_: Unpublished, WIP, soon

**Published**:
Content that is live in production for Visitors and Learners.
_Avoid_: Live, released

**Fixture content**:
Content made only to exercise the platform on staging and in tests (for example a Lab used in two Paths, or a Retired Lab with Progress). Never Published, and not a Draft: it is never meant to reach production.
_Avoid_: Test data, sample content, demo

**Retired**:
Formerly Published content taken out of navigation. Its address and any Progress on it are kept; it is never deleted.
_Avoid_: Deleted, archived, removed

**Release**:
A tagged version of hwdojo, already proven on staging, promoted to production. Content becomes Published only through a Release; a Release can be rolled back to the previous one.
_Avoid_: Deploy, version, build

## Progress

**Progress**:
A Learner's state on one Item: not started, in progress, or complete.
_Avoid_: Status, tracking

**Complete**:
A Lesson is complete when its Checkpoint is passed (or it is marked done if it has none); a Lab when its Flag is submitted; a Module or Path when all its required Items are complete. Module and Path completion is always derived from Item Progress, never stored.
_Avoid_: Finished, done, passed

## Access and payment

**Free Lab**:
A Lab any signed-in Learner can open on the Bench. Free Labs are how a Visitor tries hwdojo before paying.
_Avoid_: Trial, demo, sample

**Paid Lab**:
A Lab whose Bench opens only for a Learner holding a current Pass. Its Lessons and description stay readable by everyone.
_Avoid_: Premium, pro, locked

**Pass**:
Time-limited access to the Bench of every Paid Lab, held by one Account. Comes from a Purchase or a Grant; buying while a Pass is current extends it. When it ends, Paid Labs lock again and all Progress is kept. Never renews by itself.
_Avoid_: Subscription, membership, plan, licence

**Purchase**:
A payment by a Learner that creates or extends their Pass, made in INR or USD. A refunded Purchase ends the Pass time it gave.
_Avoid_: Order, transaction, sale

**Grant**:
A Pass given by an Admin without payment, recorded with who gave it and why. Gives exactly the same access as a Purchase. An Admin may revoke a Grant; Pass time from a Purchase ends only through a Refund.
_Avoid_: Comp, gift, voucher

**Refund**:
Money returned for a Purchase, available on request within 14 days, issued through the payment provider. Ends the Pass time that Purchase gave; Progress is kept. A chargeback counts as a Refund.
_Avoid_: Chargeback, cancellation

**Receipt**:
hwdojo's own numbered record of an INR Purchase, sent to the Learner and downloadable from their Account. Becomes the tax invoice once hwdojo is GST-registered. USD Purchases get the payment provider's invoice instead.
_Avoid_: Invoice (until GST-registered), bill

## Hardware

**Arsenal**:
The physical hardware hwdojo designs and will sell, shown on the Arsenal page. SHURIKEN Mk.I is the first; the others are announced as Coming soon. Visitors' copy may call these "tools", but in code and specs an item of the Arsenal is never a Tool, which is always emulated on the Bench.
_Avoid_: Shop, store, products

**Practice target**:
An item of the Arsenal that is a real, physical version of a Board, running the same firmware as that Board's Labs so a Learner can do them with real probes. A few have no Board yet (the glitch target, the PCB reverse-engineering board). It is never itself called a Board: a Board is always emulated.
