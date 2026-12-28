# Force Curve Lab

An interactive teaching tool that shows **where an exercise is hard and which muscles do the work**, and how both change with equipment (dumbbell, barbell, cable, machine) and positioning (pulley height, arm angle).

**For education.** Force Curve Lab is a teaching tool. Its numbers are model estimates for typical adults, not measurements of any person, and not medical, therapy or training advice. Parts of the data come from the ARMS hand model and are for non-commercial use only (see [Licences and credits](#licences-and-credits)).

Exercises (2–5 equipment variants each):

- **Arms and shoulders:** biceps curl, triceps extension, wrist curl and reverse wrist curl, lateral raise (with the Lu raise to overhead; elbow bend and arm rotation), front raise (with an overhead variant; elbow bend), chest fly, straight-arm pulldown / pullover (trunk lean). The raises, fly, curl, triceps extension and calf raise also have a 3D figure.
- **Legs:** leg extension, leg curl, calf raise, hip abduction and hip adduction (standing, side-lying and seated machines with a trunk-lean slider, the standing ones with a hip-bend slider; 3D figure, muscle shares from the OpenSim leg model), glute kickback
- **Core:** crunch (floor, decline, Swiss ball), leg raise (hanging, lying, knee bend), back extension (45° and horizontal benches), plank (forearms, hands, knees; support height), side plank, Pallof press
- **Holding muscles (isometric):** for the deadlifts, RDLs, squats and rows, the lower- and upper-back moments, the grip load per hand and the shoulders' hold on a hanging bar, under the joint table (switchable)
- **Grip:** pinch lift (block between thumb and fingers, held by friction; whole-hand model) and edge lift (one arm, block on a loading pin): open hand, half crimp and full crimp. All four fingers on the edge (bone lengths per finger, or your own), the edge's shape under each finger, how the block splits between them for least effort, FDP and FDS tendon forces and A2/A4 pulley loads per finger, the wrist's sideways load, shoulder and elbow loads, and Play: the force over one lift (lift-off, hold, set-down).
- **Multi-joint:** squat, Romanian deadlift, deadlift (conventional, sumo and trap bar), split squat / lunge, leg press, hip thrust, bench press, overhead press, bent-over row, seated cable row, chest-supported row, lat pulldown, pull-up and chin-up. These show hip, knee and ankle torques and effort together.
- **3D:** the leg press, squat, Romanian deadlift, deadlift, split squat, hip thrust, bench press, overhead press and the rows have placement controls (foot height, stance width, toe angle, knee tracking; grip width and elbow position), sideways and rotation components at the hip, knee, shoulder and elbow, and a drag-to-turn 3D view.

Each exercise links to **How the model works** ([`docs/model.html`](docs/model.html), built from the exercise's data file; the edge lift has its own [`docs/edge-lift-model.html`](docs/edge-lift-model.html)): what was computed, the assumptions and the sources. [`docs/model-limits.md`](docs/model-limits.md) explains what the models still approximate and how they were checked.

For each exercise variant it shows:

- **Side, front or top view.** Animated limb in the right posture (standing, seated, lying, kneeling), load, force direction, line of action and the **moment arm**. Single-joint lifts can zoom to the moving joint (on by default for the wrist curls).
- **Resistance vs. strength.** The load's torque at the joint compared with the muscles' strength at each angle.
- **Effort curve.** Torque ÷ strength across the range of motion. Its peak is the sticking point.
- **Muscles involved.** Estimated relative activation per muscle, shown as bars and on the wger muscle map, plus **close-ups** of the body regions where the overview is too coarse: forearm and hand, shoulder (three deltoid heads, rotator cuff, trapezius parts), hip and thigh (quadriceps and hamstring heads, gluteals, deep rotators), lower leg (gastrocnemius heads, soleus), upper arm (biceps and triceps heads, brachialis) and trunk (erector spinae columns, abdominals, psoas). Where the model only knows a group (e.g. "quadriceps"), every head shows the group's value, hatched.
- **Compare mode.** Overlay any two variants, e.g. a dumbbell curl against a Bayesian cable curl.
- **Reading while it plays.** A control bar floats at the bottom once the slider scrolls away; tap or drag on a chart to jump to that angle; on wide screens the figure stays beside the curves (header switch: Auto / Side by side / Stacked); on phones the secondary sections fold. Light and dark themes; (i) buttons explain strength and body mass.

It's a static site with no build step and no dependencies, and it works on phones. Shareable links keep the current state in the URL hash, e.g. `#v=cable-bayesian&cmp=dumbbell&kg=10`; placement sliders that differ from the variant's preset are kept too (`pl=key:value,…`).

## Run locally

```bash
npm start        # http://localhost:8080  (zero-dependency node server)
npm test         # physics unit tests (node --test)
```

ES modules and `fetch` need a web server; opening `index.html` directly from disk won't work.

## Deploy to GitHub Pages

Push to GitHub, then go to **Settings → Pages → Deploy from a branch → `main` / root**. Nothing needs building.

## How it works

| Layer | Approach | Where |
|---|---|---|
| Load torque | Live 2D statics in the browser: torque = r × F about the joint, plus the limb's own weight. Gravity's direction depends on the posture; cables pull towards the pulley; machines push through a pad with torque = m·g·r(angle) from a cam table; closed-chain lifts (calf raise) get the floor's push with a share of body weight. | `js/physics.js` |
| Strength curve | Relative torque–angle table × the user's peak torque | `strengthCurve` in exercise JSON |
| Multi-joint lifts | A solver finds the posture from the lift's constraint (centre of mass over the mid-foot, sled rail, bar path, bench and floor contacts); each joint's torque is the moment of all forces on one side of it | `js/multijoint.js`, `data/body.json` |
| Muscle activation | Demand (effort, or stabilising torque) × the muscle's angle-dependent weight × variant modifier | `js/muscles.js`, `muscles` in JSON |
| Edge lift | Finger statics: joint moments from the pad force, FDP from the DIP, FDS from the PIP, pulley loads from the tendons' bend (checked against Vigouroux et al. 2006); four fingers placed on the edge by a reach search, the block split for least effort; the force over one lift from m·(g + a) | `js/finger.js`, `js/edgefig.js` |
| Close-ups | Schematic region drawings stored as data (each muscle a belly from origin to insertion, with tendons), coloured with the same activation values | `js/regions.js`, `data/regions/*.json` |
| Exercise text and images | Fetched live from the [wger API](https://wger.de/api/v2/) and optional (the tool still works offline) | `js/wger.js` |

Each exercise is a two-segment chain (base → mid → tip, e.g. shoulder → elbow → hand or hip → knee → ankle) in its own plane, in metres from the base joint. `view` sets the frame: `side` (x forward, y towards the head), `front` (x out to the side, y towards the head) or `top` (x out to the side, y forward). Joint angles are in degrees; positive torque means the load resists the lift.

### Data honesty

The physics (layer 1) is exact for the idealised model. Strength curves and muscle weights are **approximate, curated values** and are labelled that way in the UI. Each one carries a `source` / `note` field. Replace the `TODO` sources with literature references before relying on them.

## Adding an exercise or variant

1. Add a variant to `data/exercises/<id>.json`, or copy the closest file for a new single-joint exercise and add its id to `EXERCISES` in `js/main.js` (it then appears in the Exercise menu).
2. Exercise fields:
   - Chain: `segments` (`proximal`, `distal` lengths in m, `names`, optional `massFractions` / `comFractions` for limb weight), `movingJoint` (`distal`: e.g. elbow or knee moves | `proximal`: the whole limb swings about the base), `view`.
   - Angle: `angleRange`, `angleLabel`, `angleNote`, `angleSense` (−1 if a growing angle turns the limb clockwise, e.g. the knee), `angleOffset` (degrees added for the pose, e.g. 90 at the ankle), `concentric` (`decrease` if lifting makes the angle smaller, e.g. extensions).
   - Content: `strengthCurve`, `muscles` (`driver`: `jointEffort` | `stabiliserDemand`; optional `draw`; optional `region` to show the muscle in a close-up, matched by id or `regionPath`), `postures` (body shapes for the figure), `phases`, `defaults`, `ui` (slider ranges).
3. Variant fields: `posture`, `gravity` (`{x, y}` in the exercise's frame; default straight down, `{x: 0, y: 0}` for a horizontal plane), `viewLabel`, `proximalAngle` (fixed angle of the proximal segment, or its offset when it moves), `distalBend`, `proximalSupported`, `load` (`gravity` | `cable` with `pulley` | `machine` with `padDistance` and `camProfile` `[[angle, effective radius in m]]` | `reaction` with `bodyWeight` share), `defaultLoadKg`, `muscleModifiers`, `notes`.
4. Multi-joint lifts (`"model": "multi"`) instead pick a `solver` (`standing`, `split`, `hipThrust`, `seatedRow`, and the 3D `legPress3d`, `squat3d`, `bench3d`, `press3d`, `hinge3d`, `split3d`, `hipThrust3d`, `row3d`, `pull3d`) with per-variant `params`, and list `joints` with their strength curves; each muscle names its `joint`. Copy the closest existing file.
5. Add a test in `tests/` that pins down the variant's key teaching point with a hand-computable case. `tests/exercises.test.mjs` checks every listed exercise file's structure and model-wide invariants automatically.

## Roadmap

- [x] Lateral raise (dumbbell, cable, machine)
- [x] Triceps extension, front raise, chest fly, straight-arm pulldown, leg extension, leg curl, calf raise, hip abduction, glute kickback
- [x] Hip adduction; seated abduction and adduction machines; overhead front raise and Lu raise (per-variant range of motion)
- [x] Postures (lying, seated, kneeling, horizontal plane), limb weight, body weight for closed-chain lifts
- [x] Two-joint muscles and grip in the single-joint exercises: lying vs seated leg curl, preacher, hammer and reverse curls, overhead and lying triceps (Guex 2012, Guenzkofer 2012, Kohn 2018, Kleiber 2015)
- [x] Calf raise knee angle (Cresswell 1995, Baptista 2014, Kovács 2024); rectus femoris checked, no correction (Black 1993, Bampouras 2017)
- [x] Two-joint muscles in the multi-joint lifts: calf strength by knee angle, hamstring knee-flexion strength by hip angle (Cresswell 1995, Guex 2012)
- [x] Machines with cam profiles (resistance curve as a data table): `load.type: "machine"`. Leg extension: measured profiles (Folland & Morris 2008); the lateral-raise cam is still illustrative
- [x] Resistance bands (`load.type: "band"`): band curl, band lateral raise
- [x] Multi-joint model: squat, Romanian deadlift, split squat, leg press, hip thrust, bench press
- [x] Deadlift: conventional (bar has to clear the shins) and trap bar
- [x] Overhead press in 3D: standing, wide grip, behind the neck, seated dumbbells
- [x] Bent-over row: three trunk angles, shoulder and elbow torques on top of the hinge
- [x] Seated cable row (trunk angles) and chest-supported row
- [ ] Multi-joint: measured posture rules instead of assumed ones
- [x] 3D leg press: stance width, toe angle, knee tracking
- [x] 3D squat (stance, toe angle, knee tracking, least-effort sideways floor push)
- [x] 3D bench press (grip width, elbows vs hands, shoulder and elbow components)
- [x] Bench elbows "under the bar", grips and touch points from Mausehund et al.: elbow moment arms near the measured ones
- [x] 3D Romanian deadlift, split squat (sideways balance) and hip thrust
- [x] 3D rows: grip width and elbow flare (lats vs rear delts)
- [x] Pull-ups, chin-ups and lat pulldowns: grip width and grip, body lean, elbow strength by arm angle and grip
- [x] Shoulder blades by slider in the bench (pulled back, up/down), rows (reach → squeeze) and pull-ups/pulldowns (raised → pulled down); the press needs a shoulder-blade rotation model (a shrug as a shift changes nothing)
- [ ] Measured shoulder-blade movement (scapulohumeral rhythm) and a shoulder-blade rotation model
- [x] Literature sources for the strength curves, peak strengths and limb masses (see `docs/model-limits.md`)
- [x] References section in the app: the current exercise's papers, plus every paper and resource with links and what each is used for (`data/references.json`)
- [x] Hip rotation strength by hip flexion (Uritani 2012); hammer and reverse curl muscle factors at matched effort (Coratella 2023)
- [ ] Literature for muscle activation weights, machine cam profiles and hip-extension strength vs knee angle; rear-delt and bench horizontal strength now from Lategan 2002; optionally precomputed OpenSim results as JSON
- [x] Back-view body map
- [x] wger muscle-map SVGs copied into `assets/wger` for offline use (wger exercise ids: all set and checked against wger's public exercise list)
- [x] Close-up of one body region next to the overview: forearm and hand (wrist curls; brachioradialis in the curls)
- [x] Wrist curl (seated, behind the back, cable, finger roll) and reverse wrist curl
- [x] Edge lift (one arm hanging, block on a loading pin; open hand / half crimp / full crimp): finger chain with FDS and FDP tendon forces and A2/A4 pulley loads (Vigouroux 2006, Schweizer 2001, An 1983)
- [x] Hamstring heads split by measured shares in the Romanian deadlift (Ono 2011) and leg curl (Messer 2018); other group muscles stay hatched
- [x] Edge lift: four fingers (Lin 1989 bone lengths, Lieber 1992 muscle sizes, Latz 2019 knuckle ranges), edge shape per finger, least-effort split with the quadriga link, hand tilt and roll, own finger lengths, shoulder/elbow loads, Play over one lift
- [ ] Edge lift: measured half crimp, pressure centre on deep edges, measured per-finger split, measured knuckle positions
- [x] More close-ups: shoulder (three deltoid heads, rotator cuff), hip and thigh (quadriceps and hamstring heads, gluteals, deep rotators), lower leg (gastrocnemius, soleus), upper arm, trunk
- [x] Placement sliders (edge lift, 3D lifts) saved in shareable links
- [x] Curl muscle weights over the elbow angle from measured moment arms (Murray et al. 1995); levels still estimates
- [x] Zoom to the moving joint in the side view (single-joint lifts)
- [x] OpenSim (Rajagopal model): exported and checked against every leg exercise (`docs/model-limits.md`); used for the hip abduction and adduction muscle shares and the kickback's knee bend. Its strength curves and two-joint muscle shares disagree with measurements, so those stay measured
- [ ] OpenSim muscle shares for the multi-joint leg lifts (squat, deadlift, lunge), only where an EMG paper confirms the model
- [ ] Translations (DE), lowest priority: all at once later

## Licences and credits

- Exercise descriptions, images and muscle-map SVGs: [wger.de](https://wger.de), **CC-BY-SA 3.0**, with attribution. Descriptions and images are loaded at runtime; the muscle-map SVGs are copied in `assets/wger` and stay CC-BY-SA.
- The intro video's narration: a computer voice, made with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0) through [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) (MIT).
- Code (HTML, CSS, JavaScript, tests, tools): **MIT**, see [`LICENSE`](LICENSE).
- Content (exercise data, curated numbers, notes, docs): **CC BY 4.0**, see [`LICENSE-CONTENT.md`](LICENSE-CONTENT.md), except the model data below.
- Data derived from the ARMS hand and wrist model (McFarland et al. 2021): the edge lift's 3D hand and the pinch lift (`data/opensim/arms-hand.json`, `arms-pincer*.json`, `arms-pinch-hand*.json`, `pinch-whole*.json`). **Non-commercial use only**, under the model's licence; not covered by CC BY 4.0.
- Data derived from MIT-licensed OpenSim models: the hip muscles (Rajagopal et al. 2016; Uhlrich et al. 2022) and the lumbar spine (Christophy et al. 2012) (`data/opensim/hip-muscles.json`, `lumbar-muscles.json`). **MIT**, with the copyright notices in the files.
- Cited papers are listed in the app's References section and in `data/references.json`; the papers themselves are not included.
