# MMM-SantaTracker3D

A [MagicMirror²](https://github.com/MagicMirrorOrg/MagicMirror) module that follows Santa around a 3D globe on Christmas Eve.

* Countdown to takeoff with Santa's checklist, which ticks itself off
* 3D globe with city lights, real day and night, northern lights and a glowing flight trail
* Santa's speed, presents delivered, cookies eaten and glasses of milk. They only go up while he is stopped.
* A stop in your own town, at a time you can choose, with messages for your family
* Arrival is shown in whole hours, so nobody knows exactly when he comes
* Test mode that plays the whole journey at high speed

## Installation

Put this folder in `MagicMirror/modules`, then add the module to `config/config.js`. There is nothing to install or build.

```js
{
    module: "MMM-SantaTracker3D",
    position: "middle_center",
    config: {
        names: ["Holly", "Nick"],
        town: "Denver, CO",
        arrivalTime: "23:30"
    }
},
```

If the emoji show up as empty boxes on a Raspberry Pi, run `sudo apt install fonts-noto-color-emoji` and restart.

### Smoother globe

MagicMirror's own window has the graphics chip turned off, so the globe is drawn by the processor there. It looks the same but moves less smoothly. To use the graphics chip, start MagicMirror with `ELECTRON_ENABLE_GPU=1`.

## Testing before the big day

Add `testMode: true`. The mirror pretends it is Christmas Eve, starting at midnight, and fast-forwards through the whole journey. It starts over when it ends or when MagicMirror restarts. Refreshing the page doesn't interrupt it. A red line under the globe shows that test mode is on. **Remove it before Christmas Eve.**

Set how fast it goes with `testSpeed`:

```js
testMode: true,
testSpeed: 120
```

| `testSpeed` | Mirror time per second | Takeoff to landing |
| --- | --- | --- |
| `60` | 1 minute | 25 minutes |
| `120` | 2 minutes | 12.5 minutes |
| `300` | 5 minutes | 5 minutes |
| `600` | 10 minutes | 2.5 minutes |

To watch the whole checklist, add `testStart` with 2:45 PM on December 23, such as `"2026-12-23T14:45"`. To skip ahead, add `testStart: "takeoff"`, `"arrival"` or `"landing"`.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `names` | `[]` | Who the messages are for. Without names they say "everyone". |
| `town` | `""` | Your town. |
| `lat`, `lon` | `null` | Your town's coordinates. If you leave them out, the town name is sent to OpenStreetMap once to look them up, and the answer is kept in `town-cache.json`. |
| `arrivalTime` | `null` | When Santa reaches your town, as `"HH:MM"` in 24-hour time on the mirror's clock. It must be at least an hour after takeoff and before landing. The rest of his schedule adjusts to fit. `null` uses the time the route gets there. |
| `visitMinutes` | `3` | How long he stays in your town. |
| `speedUnits` | `"mph"` | `"mph"`, `"km/h"` or `"both"`. |
| `closeMinutes` | `45` | How many minutes before the visit the "very close" message appears. |
| `width` | `800` | Width of the whole module in pixels. The text and globe shrink and grow with it. |
| `globe` | `"auto"` | `"auto"` uses the graphics chip when it can. `"simple"` never does. |
| `align` | `"center"` | `"left"`, `"center"` or `"right"`: which side of its region the module sits against. |
| `layout` | `"wide"` | `"wide"` puts the text beside the globe when there is room, `"tall"` always puts it below. |
| `fps` | `30` | Frames per second. Lower it if the mirror struggles. |
| `presentsPerCookie` | `24` | Presents delivered for each cookie eaten. |
| `presentsPerMilk` | `60` | Presents delivered for each glass of milk. |
| `checklist` | 9 jobs | List of jobs, such as `"Untangle the lights"`. They are checked off evenly between `checklistStart` and `checklistEnd`, with the last two in the hour before takeoff. To finish one at a set time, use `{ job: "Untangle the lights", hours: 48 }`, where `hours` is how long before takeoff. |
| `checklistStart`, `checklistEnd` | `"15:00"`, `"20:00"` | When most of the list is checked off, on the last evening before takeoff, so children can watch. |
| `messages` | see below | Change any of the messages. |
| `testMode` | `false` | Pretend it is Christmas Eve and fast-forward through it. |
| `testSpeed` | `120` | How many times faster than real time test mode runs. |
| `testStart` | `null` | Skip ahead in test mode: just before `"takeoff"`, `"arrival"` or `"landing"`, or a date and time such as `"2026-12-24T22:00"`. `null` starts at midnight on Christmas Eve. |

Takeoff is at 10:00 UTC on December 24 and landing at 11:00 UTC on December 25.

### Messages

Each message is `[small line, big line, note]`. Only list the ones you want to change. `{names}`, `{town}` and `{hours}` are filled in, in the checklist too (except `{hours}`).

```js
messages: {
    close: ["Santa is near {town}", "Very close!", "{names}, lights out!"]
}
```

The messages are `far`, `evening` (under 8 hours), `soon` (under 3 hours), `close`, `here`, `visited`, `landed` and `noTown` (when no town is set).

## Development

The globe code is in `src` and is bundled into `dist`. After changing it, run `npm install` and `npm run build`. `npm test` checks the journey.

## Credits

Route and city data from [MMM-SantaTracker](https://github.com/BrianHepler/MMM-SantaTracker) by Brian Hepler. Earth images by NASA. Globe drawn with [three.js](https://threejs.org). Town lookup by [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
