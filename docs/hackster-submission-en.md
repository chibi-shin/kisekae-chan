# Kisekae-chan

### NFC × StackChan  ~ Dress up your StackChan! ~

*Draw your own tag, hand it to a friend, show it off. An NFC costume system that turns StackChan into a way to communicate.*

![Costumed StackChan next to a handful of NFC tags](images/01-cover.png)
<!-- COVER: StackChan wearing a pixel-art costume on its face, a few NFC tag cards laid out beside it -->

---

## The story

My StackChan changes its costume when you hold up a tag.

Hold up a cat tag and cat ears and whiskers appear on its face in pixel art while the body LEDs sparkle. Hold up a railroad-crossing tag and, along with the crossing-gate costume, the LEDs blink left-right like a real crossing. Write "act like a cat" on the tag and the AI starts doing a cat impression on the spot.

These tags aren't store-bought. **You draw them yourself in a pixel-art editor on your phone and write them straight to a cheap NFC tag.** The art, the way the LEDs light up, and the one line for the AI all fit inside a single tag — just **504 bytes**. No server, no cloud; hold it up and it just works.

So a tag becomes *a little piece of yourself*. A kid can put a hat they drew onto a robot — hardware reacting as a natural extension of *drawing*, not *programming*.

And here's the fun part: **the tag is physical, so you can hand it over.** Give it to a friend and their StackChan turns into the character you drew. Trading tags that represent yourself becomes a new kind of "business-card exchange" — communication through StackChan.

**▶ Demo video:** https://www.youtube.com/watch?v=PT2jmLzRqRU
<!-- One continuous take: hold-up → costume overlay → LEDs → AI reaction. On Hackster, paste this URL to embed the player. -->

## What it does

Hold up one tag and three things happen at once:

1. **Costume** — the pixel art in the tag (up to 3 layers) is overlaid on the face, with per-layer animation (blink, shake, marquee scroll).
2. **LED show** — the 12 RGB LEDs in the body light up in the tag's palette colors. Six patterns (sparkle / left-right alternating / synchronized blink / steady / slow breathing / off), plus speed and per-side colors, are all specified by the tag.
3. **AI reaction** — a short line written on the tag (e.g. "act like a cat") is sent to the AI agent as an utterance, and StackChan reacts out loud.

Take the tag away and it's back to normal. Steps 1 and 2 work fully offline (only the AI reaction needs a connection).

Because a tag can be physically handed over, friends can swap tags and transform each other's StackChan into their own design — an exchange of self-expression through StackChan.

## System overview

![Kisekae-chan system overview](images/04-system-diagram.png)

*A stock StackChan kit + off-the-shelf NFC tags — no custom circuitry. (Use this as the "Schematics" image if the form asks for one.)*

## How I use the M5Stack Controller

The entire project runs on the M5Stack **StackChan** kit — nothing else. Built on StackChan's onboard hardware and the official M5Stack open-source StackChan firmware, the **CoreS3 (ESP32-S3)** does all of this:

- **Polls and reads the NFC reader** (ST25R3916, I2C). Its IRQ pin isn't wired, so I drive it from a FreeRTOS task with WUPA polling and a presence debounce of my own.
- **Parses my custom binary tag format** (including deflate decompression).
- **Renders the face + overlay with LVGL** — 64×48 pixel art scaled a fixed 5× to 320×240 with anti-aliasing off, so the pixels stay crisp.
- **Generates the 12-LED patterns** through the I2C IO-expander, integrated into the same "modifier" system as the existing blink/breathe animations.
- **Talks to the AI agent** — sends the tag's text through as an utterance.

## How it works

### Fitting everything into one tag — a format built for StackChan

An NTAG215's user area is just **504 bytes**. To fit the art, animation, LEDs and text, I designed a custom format.

Space is saved three ways: **one shared palette across all layers at 4 bpp**, **bounding-box trimming that never stores transparent pixels**, and **a single deflate pass** (pixel art compresses well). The editor's capacity meter shows the *actual* deflated size, not an estimate, so "it should fit but won't write" never happens.

It may look like a cheap medium, but that's exactly what makes it shine on StackChan. Pixel art is the headline: the fun is in maximizing expressiveness from the *minimum* amount of data.

### Making the LEDs match the tag

LED colors are given as **palette indices, not RGB values**. They reference the same palette as the artwork, so whatever you draw, the LEDs light up in colors that match the picture.

For the railroad-crossing tag: pattern = alternating, both sides red (by palette index), speed 1.0×. The two sides swap on and off like a real crossing.

### Passing the AI text straight through

The tag's text is sent to the AI as-is, unwrapped. At first I wrapped it ("react briefly to '◯◯'"), but the AI treated the tag text as a *quote* rather than an *instruction* and echoed back "you mean '◯◯'?" Once I switched to passing it straight through — **what's written on the tag literally becomes the instruction** — the tag author gets full control of the experience. (It currently reuses the wake-word path, so there's a length limit to iron out.)

### The authoring side — the tag-writer app

As a first cut I built it as an app on my own NFC-capable iPhone. A pixel-art editor (1 finger = draw, 2 fingers = pan/zoom, Bresenham interpolation for fast strokes, a symmetric mirror mode, a real-deflate capacity meter) through to NFC writing, all on the phone. You can also read an existing tag back in and remix it.

![The tag-writer app — drawing cat whiskers in mirror mode](images/03-editor.png)
<!-- tag-writer editor, mirror mode ON, drawing symmetric cat whiskers -->

## Repository (source & reproducing it)

The project runs by flashing the firmware from the public repository onto a stock StackChan (M5Stack kit) — no extra electronics required. *(You do need a way to write the tags.)*

Build details, the NFC tag format spec, and design decisions are collected in the repository README and the design write-up.

- **GitHub:** https://github.com/chibi-shin/kisekae-chan

## Hardware

| Hardware | Role |
|---|---|
| **M5Stack StackChan Kit (with CoreS3 controller)** | The whole device. CoreS3 = ESP32-S3, 320×240 touch display |
| Built in: ST25R3916 NFC reader (I2C) | Reading tags |
| Built in: 12× RGB LED (via IO expander) | LED show |
| Built in: 2× servo, speaker, microphone | Head motion / AI voice |
| NTAG215 NFC tags (cards or stickers, off-the-shelf) | Costume tags |
| An NFC-capable smartphone | Creating tags with the tag-writer app |

*No extra electronics — it all runs on the stock StackChan kit's built-in hardware.*

## Challenges

### Cramming into 504 bytes — the constraint that defined the product

This was the hardest part, and the biggest lesson. I first aimed at a general-purpose format that could even transfer full-color photos or arbitrary images to a tag. But an NTAG215's user area is only **504 bytes**. The more I tried to cram in, the more the capacity pushed back — and I was forced to answer "what am I actually trying to do with StackChan, and who is it for?"

The answer wasn't "reproduce photos in high fidelity" — it was "let anyone easily *draw, hold up, and communicate*." And for that, color count and resolution can be dialed way down. In fact, the "pixel art" constraint produced both the approachability of something anyone can make (an extension of doodling) and a crisp look that doesn't fall apart when scaled up. Narrowing colors to a shared palette even made the LED-linking design almost free. The constraint defined the direction of the product itself.

## Future work

- **Vector drawing & a programming-education angle:** adding vector (shapes and lines) drawing on top of pixel art could turn it into simple teaching material for "build a picture from coordinates, shapes and parameters" — programming-flavored thinking, one step beyond doodling.
- **Make tag-writer truly for everyone:** today it assumes an NFC-capable phone and a dev setup. I want to widen the supported platforms and distribution so far more people can make tags and play right away.
