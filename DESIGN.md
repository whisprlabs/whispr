# Design

Reading Whispr as: a private messenger for people who care how their tools are made, in a quiet interface with a loud pulse. Dial: ENERGY 2 / RHYTHM 3 / MOTION 3.

## The idea

The logo is a "w" drawn as a sound wave that settles into a full stop. Everything follows from that: type gets louder, lines ring when touched, and things overshoot, settle and stop.

## Choices, and why

- **Rose (`#F43F5E`) is the full stop.** It marks the one thing that matters: the main action, something new, a message that was read. It isn't used for decoration.
- **Neutral surfaces with one-pixel lines.** Messages are the content, so the frame stays quiet. Shadows only appear on things that float above the page.
- **Mona Sans.** Its weight can be animated, which lets a headline start as a whisper. It stays clear at 11 px.
- **Four radii,** scaled together by the "Corners" setting. Full circles are for people, counts and the full stop.
- **Type sizes:** 11, 12, 13, 14, 15, 18, 20, 24, 30 and 38/60 px. The two largest are only for the home page headline.
- **Icons are Lucide,** at one weight, because they stay readable next to small text. Each one moves in a way that fits what it does.

## Motion

Two curves in `apps/web/src/motion.css`: `--spring` for things that arrive or get pressed, `--settle` for things that travel.

| What                     | Movement                          | Why                                          |
| ------------------------ | --------------------------------- | -------------------------------------------- |
| A new message            | Springs from its sender's side    | Shows who spoke without reading              |
| Read                     | The full stop drops into place    | The message has come to rest                 |
| Conversation list        | Rows travel to their new place    | You can follow what moved                    |
| Tabs, filters, open chat | One highlight slides between them | Shows where you came from                    |
| Theme and accent         | Spreads from the control you used | Links cause and effect                       |
| What the server gets     | Your words turn into ciphertext   | Explains encryption in a second              |
| Typing, recording        | Four bars, as long as it lasts    | The only loops, because it's still happening |

Rules: rows that were already there don't move. Fades stay under 200 ms. "Reduce motion", in the app or the system, turns all of it off.

## Customizing

Any accent works. `apps/web/src/lib/accent.ts` moves it just far enough to stay readable and works out every colour next to it, and a test checks that for over a hundred colours in every theme.
