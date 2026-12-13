# Changelog

What changed in the Roland SP-404MKII Interactive Cheat Sheet, newest first. The site shows this file as its [What's new](https://gustavares.github.io/sp404mk2cheatsheet/changelog/) page, and the version pill in its header is the `version` in `package.json`.

Every merge to `main` deploys the site, so every merge that changes more than documentation gets its own version and an entry here: run `npm run bump -- patch` (a fix), `minor` (a feature) or `major`, then fill in the entry it starts. `npm run check` fails until the two agree. Documentation-only changes need neither. The format is described in the [README](./README.md#releases).

Dates are the day a release reached the site, in UTC. Releases before 0.3.0 were numbered afterwards, one per deploy of this fork.

## [0.7.0] - 2026-12-13 - Record your sets

The **Jam recorder**, under the visualizer, records the SP's USB audio for up to two hours, long enough for a DJ practice set. Play takes back on the page, or download them as 24-bit WAV. ([#8](https://github.com/gustavares/sp404mk2cheatsheet/pull/8))

### Added

- **Jam recorder** under **Audio from the SP**: **Record** takes the input you're listening to, with a timer, a level meter, a clipping warning and a live waveform. **Monitor** doesn't change what's recorded.
- Takes run up to two hours. The audio is written as WAV while you play, so a long set doesn't fill the computer's memory.
- Each take has a waveform to click or drag through, **Play**, and **Download WAV** (24-bit). Takes stay in this browser until you delete them, and deleting one asks first.
- When you stop listening or the SP is unplugged, the take is saved up to that point. While a take records, the browser asks before the tab closes.

## [0.6.0] - 2026-12-13 - Hear the SP through your computer

**Monitor**, next to the visualizer's input picker, plays the SP's USB audio through your computer's speakers or headphones. It starts off every time you listen, and stays silent when it could feed back. ([#7](https://github.com/gustavares/sp404mk2cheatsheet/pull/7))

### Added

- **Monitor** in **Audio from the SP** plays the SP straight to the computer's speakers or headphones, with nothing in between that adds delay. It lights green while it plays.
- It plays only an input named SP-404, so a microphone the page fell back to can't feed back into your speakers.
- It stays silent while the computer's sound output is the SP itself, because with **EXT SOURCE** lit the SP sends what the computer plays back out over USB. Chrome and Edge can tell; in other browsers a note asks you to check.

## [0.5.0] - 2026-12-13 - See the SP's audio

**Listen to the SP** on the cheat sheet opens a visualizer of the SP's USB audio: an oscilloscope with the note it hears, a spectrum, a spectrogram and a stereo view. It shares the input with Lessons and never plays it through your speakers. ([#6](https://github.com/gustavares/sp404mk2cheatsheet/pull/6))

### Added

- **Audio from the SP** under the live MIDI panel. **Listen to the SP** asks the browser for the input and picks the one named SP-404 when there is one.
- **Scope**: the waveform, held still on a pitched sound, with 1, 2, 4 or 8 cycles, the note, frequency and cents it hears, and automatic vertical zoom.
- **Spectrum** on a log frequency axis with peak hold, and markers on a pitched sound's fundamental and harmonics.
- **Spectrogram**: the spectrum scrolling over time.
- **Stereo**: a goniometer with correlation, balance and width, to see how wide a mix is and whether it cancels in mono.
- Hints when nothing plays, when the input is quiet (with where the SP's USB OUT gain is), and when the input isn't the SP.

## [0.4.0] - 2026-12-13 - Live from the SP on the cheat sheet

Connect the SP-404 over MIDI right on the cheat sheet, not only in Lessons: the drawing lights the pads you play, and a new **Live from the SP** panel under it shows DJ mode, the effect knobs and the looper as you use them. ([#5](https://github.com/gustavares/sp404mk2cheatsheet/pull/5))

### Added

- **Connect SP-404** under the drawing. Pads light as you hit them, and in DJ mode the play, return, SYNC, CUE, BEND and BPM pads light too. BEND, BPM and return stay lit while you hold them.
- The CTRL 1–3 knobs on the drawing turn to the values the SP reports, with a ring that shows how far.
- **DJ mode** readouts: CH1, CH2 and pattern sequencer levels, the crossfader as CH1:CH2, playing or paused, SYNC and CUE, and the buttons held right now.
- **Effect knobs**: Ctrl 1–6 for BUS 1–4 and INPUT, as the SP reports them.
- **Looper**: sampling or stopped, the CTRL 3 value, and the last action (DEL, overdub, UNDO, REDO, EXIT, tempo reset). The MIDI chart only lists these in a footnote, so they may not show up on every unit.

## [0.3.1] - 2026-12-13 - Listening stops when you stop it

**Listen to the SP** in Lessons no longer says it's listening after you stop it, or after the SP is unplugged while its input is still opening or switching. ([#4](https://github.com/gustavares/sp404mk2cheatsheet/pull/4))

### Fixed

- Stopping while an input is opening or switching now stops for good: no error message afterwards, and the page doesn't open the SP again a moment later.
- Unplugging the SP while its input is opening or switching shows it as disconnected, and listening picks up again by itself when you plug it back in. Before, the page could say **Listening** with nothing connected.
- A newly picked input is named as soon as it's connected, and when two picks overlap, the newer one wins.
- An answer to the browser's permission prompt that comes after you stopped no longer shows a "blocked" message.

## [0.3.0] - 2026-12-13 - What's new page

The version pill in the header now shows the cheat sheet's own version and opens this release log. ([#3](https://github.com/gustavares/sp404mk2cheatsheet/pull/3))

### Added

- **What's new** page with every release, its date, what changed and links to the pull request behind it. On a phone the versions are a row of chips; on a wide screen they're a list beside the notes.
- A dot on the version pill when the site has changed since your last visit. Releases you haven't seen yet are marked **New**.
- Release checks in `npm run check`: `package.json`, `package-lock.json` and the newest entry in `CHANGELOG.md` have to name the same version, and a branch that changes anything besides documentation has to bump it. `npm run bump -- minor` bumps the version and starts the entry.
- Unit tests with Vitest (`npm test`), and a check on every pull request that runs `npm run check`, `npm run lint`, `npm test` and `npm run build`. The deploy to GitHub Pages runs the lint and the tests too.

### Changed

- The pill used to show `v5.50`, the SP-404MKII firmware the shortcuts are checked against, which is why it never changed. The firmware is now named in Menu & About.
- All, My Sheet and Lessons take you back to the cheat sheet from other pages.
- The MIDI note map and audio level checks that `npm run check:sense` ran are unit tests now.

## [0.2.0] - 2026-11-27 - Lessons for the whole manual

The lessons now cover the whole v5.50 manual, as a short core path with side lessons. ([#2](https://github.com/gustavares/sp404mk2cheatsheet/pull/2))

### Added

- **Normal mode**: a short core path for making a track, with side lessons for the rest of the manual.
- **DJ mode**: the short core path to a first set, with a side lesson for every other documented DJ feature.
- Side lessons never block the core path, and every lesson is also listed by manual chapter.

## [0.1.0] - 2026-11-27 - Guided lessons for a first DJ set

The first release of this fork of [cntrvsy/sp404mk2cheatsheet](https://github.com/cntrvsy/sp404mk2cheatsheet): the cheat sheet, and a new Lessons tab for a first DJ-mode set. ([#1](https://github.com/gustavares/sp404mk2cheatsheet/pull/1))

### Added

- The cheat sheet: 101 shortcuts, each checked against a verbatim quote from the Roland v5.50 Reference Manual, a clickable 1:1 faceplate that filters them, search that knows DAW and community slang, **My Sheet** with an ink-friendly print, and an offline app.
- **Lessons**: nine short, hands-on lessons for a first DJ-mode set. Each step lights the controls to use on the faceplate and says what to press and what to listen for. Your progress stays in your browser.
- **Connect SP-404** (Web MIDI, Chrome or Edge) and **Listen to the SP** (the audio input) can move a step on when the SP sends the matching pad, knob or DJ control, or when the loop is heard. Both are optional: Done / Next always works.
