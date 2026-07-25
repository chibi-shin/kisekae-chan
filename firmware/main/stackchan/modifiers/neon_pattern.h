/*
 * SPDX-FileCopyrightText: 2026 M5Stack Technology CO LTD
 * SPDX-FileCopyrightText: 2026 chibi-shin
 *
 * SPDX-License-Identifier: MIT
 */
#pragma once
#include "../modifiable.h"
#include "../utils/random.h"
#include <hal/hal.h>
#include <cstdint>
#include <cstddef>
#include <vector>

namespace stackchan {

/**
 * @brief Drives the neon LEDs with a structured pattern, e.g. from an NFC
 * tag's LED-effect block: random palette sparkle, railroad-crossing style
 * alternate blink, synchronized blink, static glow, or slow breathing.
 *
 * Each side gets a color pool: an empty pool keeps that side dark, Twinkle
 * picks randomly from the pool, every other pattern uses pool[0] (Twinkle's
 * first application uses pool[0] left / pool[1] right to mirror the artwork).
 * Speed is the tag convention: 0-255 with 128 = 1.0×, clamped to 0.25-4×.
 *
 * Color transitions go through NeonLight's fade animation; crisp patterns
 * (Alternate/Blink) shorten the fade and the destructor restores the default,
 * so later users (e.g. face-animation keyframes) are unaffected.
 */
class NeonPatternModifier : public Modifier {
public:
    enum class Pattern : uint8_t { Twinkle, Alternate, Blink, Static, Breath, Off };

    NeonPatternModifier(Pattern pattern, uint8_t speed, std::vector<uint32_t> leftPool,
                        std::vector<uint32_t> rightPool)
        : _pattern(pattern), _left_pool(std::move(leftPool)), _right_pool(std::move(rightPool))
    {
        _speed_scale = speed / 128.0f;
        if (_speed_scale < 0.25f) _speed_scale = 0.25f;
        if (_speed_scale > 4.0f) _speed_scale = 4.0f;
    }

    ~NeonPatternModifier()
    {
        if (_target) {
            _target->leftNeonLight().setDuration(kDefaultFadeSec);
            _target->rightNeonLight().setDuration(kDefaultFadeSec);
        }
    }

    void _update(Modifiable& stackchan) override
    {
        _target      = &stackchan;
        uint32_t now = GetHAL().millis();
        switch (_pattern) {
            case Pattern::Twinkle:
                twinkle(now, _tw_left, stackchan.leftNeonLight(), _left_pool, 0);
                twinkle(now, _tw_right, stackchan.rightNeonLight(), _right_pool, 1);
                break;
            case Pattern::Alternate:
                phased(now, stackchan, kAlternateHalfMs, 0.06f, /*antiphase=*/true);
                break;
            case Pattern::Blink:
                phased(now, stackchan, kBlinkHalfMs, 0.06f, /*antiphase=*/false);
                break;
            case Pattern::Breath:
                breath(now, stackchan);
                break;
            case Pattern::Static:
                if (!_started) {
                    _started = true;
                    apply(stackchan.leftNeonLight(), poolColor(_left_pool), 100);
                    apply(stackchan.rightNeonLight(), poolColor(_right_pool), 100);
                }
                break;
            case Pattern::Off:
                if (!_started) {
                    _started = true;
                    apply(stackchan.leftNeonLight(), 0, 100);
                    apply(stackchan.rightNeonLight(), 0, 100);
                }
                break;
        }
    }

private:
    static constexpr float kDefaultFadeSec   = 0.3f;  ///< NeonLight's stock fade
    static constexpr uint32_t kAlternateHalfMs = 500;
    static constexpr uint32_t kBlinkHalfMs     = 400;
    static constexpr uint32_t kBreathHalfMs    = 1200;

    struct TwinkleState {
        bool started       = false;
        uint32_t next_tick = 0;
        size_t last_index  = 0;
    };

    uint32_t scaled(uint32_t baseMs) const
    {
        return (uint32_t)(baseMs / _speed_scale);
    }

    static uint32_t poolColor(const std::vector<uint32_t>& pool)
    {
        return pool.empty() ? 0 : pool.front();
    }

    static void apply(addon::NeonLight& light, uint32_t c, int brightPct)
    {
        light.setColor((uint8_t)(((c >> 16) & 0xFF) * brightPct / 100),
                       (uint8_t)(((c >> 8) & 0xFF) * brightPct / 100),
                       (uint8_t)((c & 0xFF) * brightPct / 100));
    }

    /// Alternate/Blink: square-wave phases; antiphase makes the sides swap
    /// (railroad-crossing look), otherwise they flash together.
    void phased(uint32_t now, Modifiable& sc, uint32_t baseHalfMs, float fadeSec, bool antiphase)
    {
        if (_started && now < _next_tick) return;
        if (!_started) {
            sc.leftNeonLight().setDuration(fadeSec);
            sc.rightNeonLight().setDuration(fadeSec);
        }
        _started = true;
        _phase   = !_phase;
        bool right_on = antiphase ? !_phase : _phase;
        apply(sc.leftNeonLight(), _phase ? poolColor(_left_pool) : 0, 100);
        apply(sc.rightNeonLight(), right_on ? poolColor(_right_pool) : 0, 100);
        _next_tick = now + scaled(baseHalfMs);
    }

    /// Breath: fade the full half-cycle up to the color, then down to a dim
    /// ember (not fully dark, so the glow reads as breathing, not blinking).
    void breath(uint32_t now, Modifiable& sc)
    {
        if (_started && now < _next_tick) return;
        uint32_t half = scaled(kBreathHalfMs);
        if (!_started) {
            sc.leftNeonLight().setDuration(half / 1000.0f);
            sc.rightNeonLight().setDuration(half / 1000.0f);
        }
        _started = true;
        _phase   = !_phase;
        int bright = _phase ? 100 : 8;
        apply(sc.leftNeonLight(), poolColor(_left_pool), bright);
        apply(sc.rightNeonLight(), poolColor(_right_pool), bright);
        _next_tick = now + half;
    }

    void twinkle(uint32_t now, TwinkleState& side, addon::NeonLight& light,
                 const std::vector<uint32_t>& pool, size_t initialIndex)
    {
        if (side.started && now < side.next_tick) return;

        if (pool.empty()) {  // this side is set to "off"
            if (!side.started) {
                side.started = true;
                apply(light, 0, 100);
            }
            return;
        }

        auto& rng = Random::getInstance();
        size_t idx;
        int brightness;  // percent
        if (!side.started) {
            // First application mirrors the artwork: left = first color,
            // right = second (wrapping for single-color pools).
            idx        = initialIndex % pool.size();
            brightness = 100;
        } else {
            idx = (size_t)rng.getInt(0, (int)pool.size() - 1);
            if (pool.size() > 1 && idx == side.last_index) {
                idx = (idx + 1) % pool.size();  // force a visible change
            }
            brightness = rng.getInt(45, 100);
        }
        apply(light, pool[idx], brightness);

        side.started    = true;
        side.last_index = idx;
        side.next_tick  = now + (uint32_t)rng.getInt((int)scaled(300), (int)scaled(900));
    }

    Pattern _pattern;
    float _speed_scale = 1.0f;
    std::vector<uint32_t> _left_pool;
    std::vector<uint32_t> _right_pool;

    Modifiable* _target = nullptr;
    bool _started       = false;
    bool _phase         = false;
    uint32_t _next_tick = 0;
    TwinkleState _tw_left;
    TwinkleState _tw_right;
};

}  // namespace stackchan
