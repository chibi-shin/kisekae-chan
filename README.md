# Kisekae-chan

### NFC × StackChan  ~ Dress up your StackChan! ~

*Draw your own pixel-art costume on your phone, write it to a cheap NFC tag, and hold it to StackChan — the art overlays on its face, the body LEDs light up to match, and the AI reacts to a line you embedded. It all fits in a single **504-byte** tag, and works offline.*

![Costumed StackChan next to a handful of NFC tags](docs/images/01-cover.png)

> A community fork of the official M5Stack **StackChan** that adds an **NFC "costume tag"** system. Everything you make lives on one physical tag you can draw, write, and **hand to a friend** — turning StackChan into a little way to communicate.

**▶ Demo video:** https://www.youtube.com/watch?v=PT2jmLzRqRU

## What it does

Hold up one tag and three things happen at once:

1. **Costume** — the tag's pixel art (up to 3 layers) overlays on the face, with per-layer animation.
2. **LED show** — the 12 body RGB LEDs light up in the tag's palette (6 patterns: sparkle / alternating / blink / steady / breathe / off).
3. **AI reaction** — a short line written on the tag is spoken back by the AI agent.

Take the tag away and it's back to normal. Steps 1–2 work fully offline (only the AI reaction needs a connection). And because a tag is physical, you can hand it to a friend and transform *their* StackChan into your design.

## System overview

![Kisekae-chan system overview](docs/images/04-system-diagram.png)

## What's in this fork

| Path | What it is |
|---|---|
| [`tag-writer/`](tag-writer/) | React Native (Expo) app — draw pixel art and write it to a tag |
| [`firmware/main/stackchan/`](firmware/main/stackchan/) | Tag parsing (`rfid/`), on-face overlay (`overlay/`), LED patterns (`modifiers/neon_pattern.h`) |
| [`docs/nfc-tag-system.md`](docs/nfc-tag-system.md) | Design write-up: the 504-byte format, LED design, war stories (日本語) |
| [`docs/hackster-submission-en.md`](docs/hackster-submission-en.md) | Project write-up (English) |
| [`hardware/`](hardware/) | 3D-printable costume parts (e.g. the brick hat), CC BY 4.0 |

**Hardware:** a stock **M5Stack StackChan** kit (CoreS3 / ESP32-S3) + off-the-shelf **NTAG215** tags + an NFC-capable phone to author them. No extra electronics.

**Build:** fetch deps (`python firmware/fetch_repos.py`) → `idf.py build flash` (ESP-IDF v5.5). See the write-ups above for details.

## License & credit

MIT, same as upstream (see [`LICENSE`](LICENSE) / [`NOTICE`](NOTICE)). Base project © M5Stack Technology CO LTD; costume-tag additions © [chibi-shin](https://x.com/chibishin5). Use it freely — if you build something with it, a mention or a hello on **[X @chibishin5](https://x.com/chibishin5)** would make my day. 🙌

---

<!-- ============================================================= -->
<!--        Below is the original M5Stack StackChan README         -->
<!-- ============================================================= -->

# StackChan Open-Source

<img src="https://m5stack-doc.oss-cn-shenzhen.aliyuncs.com/1205/K151_stack_chan_main_pictures_01.webp" width="60%">

Here are StackChan related open-source resources, including source code of the StackChan firmware, remote controller firmware, mobile app (iOS and Android), and server. 

Update of this repo could be a little late than the released firmware and mobile app. 

----

<img src="https://cdn.shopify.com/s/files/1/0056/7689/2250/files/5a589623895f65487717894d9240f6b8.png" width="60%">

**StackChan is a super kawaii AI desktop robot co-created by M5Stack and the user community.** It uses the M5Stack **flagship IoT development kit [CoreS3](https://docs.m5stack.com/en/core/CoreS3)** as its main controller, powered by an ESP32-S3 SoC featuring a 240 MHz dual-core processor, with 16MB Flash and 8MB PSRAM onboard, and supporting Wi-Fi and BLE. The main unit also integrates a 2.0-inch capacitive touch display with a high-strength glass cover, a 0.3 MP camera, a proximity & ambient light sensor, a 9-axis IMU (accelerometer + gyroscope + magnetometer), a microSD card slot, a 1W speaker, dual microphones, and power/reset buttons. 

The **robot body**, connected to the main unit, includes a USB-C interface for power and data, a 550 mAh battery, two feedback servos (360-degree continuous rotation on the horizontal axis and 90-degree movement on the vertical axis), two rows totaling 12 RGB LEDs, infrared transmitter and receiver, a three-zone touch panel, and a full-featured NFC module. 

The **factory firmware** is feature-rich, including an AI Agent, lively and expressive animations, ESP-NOW wireless remote control, and online app downloads. It can connect to a mobile app for video viewing, remote avatar control, and more, and also supports online updates (OTA). The product also supports programming via Arduino, UiFlow2, and other methods, and can connect to various expansion units in the M5Stack ecosystem, making it easy to implement a wide range of custom functions. 

> ⚠️ Do not forcibly rotate any movable parts connected to the motors by hand when you are unsure whether the motors are powered and under control, as this may cause hardware damage. 

- Purchase link: [M5Stack Official Store](https://shop.m5stack.com/products/stackchan-kawaii-co-created-open-source-ai-desktop-robot) | [淘宝 Taobao](https://item.taobao.com/item.htm?id=1042238294510)

- Product document page: [English](https://docs.m5stack.com/en/StackChan) | [日本語](https://docs.m5stack.com/ja/StackChan) | [中文](https://docs.m5stack.com/zh_CN/StackChan)

- Board support package: https://github.com/m5stack/StackChan-BSP

Thank you to the contributors of the StackChan community, especially: 

| ![](https://m5stack-doc.oss-cn-shenzhen.aliyuncs.com/1205/avatar_stack_chan.jpg) | ![](https://m5stack-doc.oss-cn-shenzhen.aliyuncs.com/1205/avatar_takao.jpg) |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [@stack_chan](https://x.com/stack_chan)                                          | [@mongonta555](https://x.com/mongonta555)                                   |
| Shinya Ishikawa                                                                  | Takao Akaki                                                                 |
