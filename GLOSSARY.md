# hwdojo

hwdojo, the Hardware Hacker's Workbench, teaches hardware hacking through structured paths of reading and hands-on emulated labs.

## People

**Account**:
The signed-in identity of a person on hwdojo; roles are attached to it. One per verified email, however the person signs in. An Admin may disable an Account (it can't sign in, its data is kept); only its owner can delete it.
_Avoid_: User, profile

**Visitor**:
A person browsing hwdojo without signing in. Can read, but nothing they do is recorded.
_Avoid_: Guest, anonymous user

**Learner**:
An Account using hwdojo to learn.
_Avoid_: Student, user, customer

**Admin**:
A role on an Account that can manage the platform and other Accounts.

**Reviewer**:
A role on an Account that can preview Draft content on staging. Previewing is not approving: publishing is the author's act.

## Learning

**Level**:
The difficulty tier of a Path: CHH (Certified Hardware Hacker), CHHP (Professional), CHHE (Expert). A property of a Path, not a container of Paths.
_Avoid_: Tier, grade, track

**Path**:
An ordered sequence of Modules that takes a Learner from one capability to another.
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

**Step**:
One guided task within a Lab, with free hints and a Check. Steps guide the Learner but never gate the Flag.
_Avoid_: Task, stage, item

**Check**:
The condition on the Bench's state that marks a Step as met.
_Avoid_: Validator, test

**Flag**:
The secret a Learner recovers from the Bench and submits to prove a Lab is complete. One per Lab.
_Avoid_: Answer, code, token

## Content lifecycle

**Draft**:
Content (a Path, Lesson or Lab) being written. Visible only on staging, to Reviewers and Admins; never present in production.
_Avoid_: Unpublished, WIP, soon

**Published**:
Content that is live in production for Visitors and Learners.
_Avoid_: Live, released

**Retired**:
Formerly Published content taken out of navigation. Its address and any Progress on it are kept; it is never deleted.
_Avoid_: Deleted, archived, removed

## Progress

**Progress**:
A Learner's state on one Item: not started, in progress, or complete.
_Avoid_: Status, tracking

**Complete**:
A Lesson is complete when its Checkpoint is passed (or it is marked done if it has none); a Lab when its Flag is submitted; a Module or Path when all its required Items are complete. Module and Path completion is always derived from Item Progress, never stored.
_Avoid_: Finished, done, passed
