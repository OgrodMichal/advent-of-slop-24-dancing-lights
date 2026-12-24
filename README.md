# Clap-powered aurora

Northern lights over a sleeping fjord village. Hum and the curtains of light bend with your voice; clap and a
shooting star crosses the sky. Day 24, "Dancing lights", of [Advent of AI Slop](https://advent-of-slop.quesma.com/day/24/).

**[Open the page](https://ogrodmichal.github.io/advent-of-slop-24-dancing-lights/)**

- **Hum:** a wave runs outwards along the curtains. A higher note makes tighter folds, a louder one a brighter sky.
- **Clap:** a shooting star; a harder clap makes a brighter one.
- **No microphone:** play the built-in carol, tap the sky (or press Space) for a shooting star, or press and hold to hum.

The sound is analysed in the browser. Nothing is recorded or sent.

## How it works

- **Aurora:** a WebGL 2 shader draws where electrons rain down, seen from above, then marches rays through the
  atmosphere from 90 to 330 km over a curved Earth. Each gas glows at its own altitude: a pink nitrogen hem, green
  oxygen, then violet and thin red on top.
- **Village:** modelled in code and path-traced with Blender's Cycles, once for each direction the light can come from
  (`bake/`). The page mixes those pictures using the current colour of the sky, so snow and roofs are lit by the
  aurora. The water mirrors the live sky.
- **Sound:** pitch comes from the McLeod method, claps from sudden jumps in the high frequencies.

To render the village again (Python 3.13, `pip install bpy==5.2.6 scipy pillow`):

```sh
mkdir -p out && python bake/scene.py "$PWD/out" 3072 144 front left right back lamps sky water
python bake/pack.py out public/village
```

## Sources

- "Silent Night": melody by Franz Xaver Gruber, 1818, public domain; synthesised in the browser.
- No other external pictures, sounds, models or data.

## How it was made

Claude Opus 5.6 in Claude Code. About 70,000 output tokens, 165,000 tokens written to the cache and 1.9 million read
from it.

```sh
pnpm install
pnpm dev
pnpm build
```
