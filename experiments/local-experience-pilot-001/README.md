# A/C local experience evidence — 6 December 2026

Historical experiment: the A/C tasks are not part of the current full-game suite. Use the [frozen v0.1 checkout](https://github.com/Dianxing-Dark/PWB/tree/2fc1589dd5b76b826c5093b8223ac28d7924951c) to run the commands below.

**20 tasks; 220 reference item decisions.** 79 measured with cited evidence; 81 partial evidence not scored; 20 unknown; 40 N/A. Three generated-build comparators are reported separately. This collector made no model calls. Externally obtained Qwen grades are individual levels (0–4) on the submitted evidence, not game totals.

Archived guide: 25 A/C layouts, 187 passed checks, 13 passed scripted journeys. Fresh reference first pass: {"pass":135,"unverified":10}; inspect each full retest separately. Each frozen build also received 3 controlled local trials; the first trial was captured at six adjacent instants. These are separate observations. A01 and C01 current primary artifact digests differ from the guide; never import its verdicts onto those bytes.

[Full item-by-task table](items.md) · [Machine results with per-case traces, source pointers and image SHA-256](results.json) · [Frozen collector source](https://github.com/Dianxing-Dark/PWB/blob/2fc1589dd5b76b826c5093b8223ac28d7924951c/scripts/experience/local-profiles.mjs) · [20-task reference batch](../../runs/pwb-exp-dec06/local/llm-index.json) · [3 generated comparators](../../runs/pwb-exp-dec06/local/llm-index-generated.json)

## Multimodal judgments (read-only receipt ingestion)

**reference:** 20/20 validated receipts; 76 non-null item levels.

| Task | First impression | Art | Motion | Control | Pacing | Learning | Receipt |
|---|---:|---:|---:|---:|---:|---:|---|
| A01 | 2 | 2 | 2 | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A01.json) |
| A02 | 2 | 2 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A02.json) |
| A03 | 2 | 2 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A03.json) |
| A04 | 2 | 2 | 2 | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A04.json) |
| A05 | 2 | 2 | 2 | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A05.json) |
| A06 | 2 | 2 | 2 | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A06.json) |
| A07 | 2 | 2 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A07.json) |
| A08 | 2 | 2 | — | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A08.json) |
| A09 | 2 | 2 | 2 | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A09.json) |
| A10 | 2 | 2 | 2 | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/A10.json) |
| C01 | 2 | 3 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C01.json) |
| C02 | 2 | 3 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C02.json) |
| C03 | 2 | 2 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C03.json) |
| C05 | 2 | 4 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C05.json) |
| C06 | 2 | 2 | — | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C06.json) |
| C07 | 2 | 2 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C07.json) |
| C08 | 2 | 2 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C08.json) |
| C09 | 2 | 2 | — | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C09.json) |
| C10 | 2 | 2 | 2 | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C10.json) |
| C12 | 2 | 3 | 2 | — | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/reference/C12.json) |

**generated:** 3/3 validated receipts; 9 non-null item levels.

| Task | First impression | Art | Motion | Control | Pacing | Learning | Receipt |
|---|---:|---:|---:|---:|---:|---:|---|
| A07 | 2 | 3 | 2 | 4 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/generated/A07.json) |
| C06 | 3 | 4 | — | 2 | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/generated/C06.json) |
| C12 | 2 | 3 | — | — | — | — | [validated](../../runs/pwb-exp-dec06/final-judges/generated/C12.json) |

A dash is not zero. A receipt can be valid while the judge abstains, an answer is isolated as invalid, or an item has no admissible packet evidence. See each item’s receipt disposition in `results.json`. No cross-tier weighting, normalization or free-choice estimate. Re-run only `report` and `check` to ingest further receipts; never rebuild a submitted packet.

## How to read the tables

**M** = measured with cited evidence (a validated model item level or a scoped objective observation); **P** = partial evidence not scored; **U** = unknown (a necessary experiment is missing); **N/A** = no such construct at this tier. Counts in the replay columns are passed cases / scheduled cases, not experience ratings. A retest is another complete report; the first attempt remains visible. A screenshot timeout or an external visual review requirement is not a confirmed gameplay defect.

| Task | Mechanism sampled | Fresh replay | Retest | Local milestone | Controlled choice pair | Item detail |
|---|---|---:|---:|---:|---|---|
| A01 | box makes then releases lower plate contact | [5/5](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-52-33-537Z-87834/A01/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a01) |
| A02 | box makes then releases same-plane contact | [5/5](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-52-33-525Z-87833/A02/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a02) |
| A03 | board at low dock and ride outbound | [6/6](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-52-33-557Z-87835/A03/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a03) |
| A04 | walk through intermediate ramp height to upper deck | [5/5](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-52-43-185Z-88012/A04/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a04) |
| A05 | take the same-floor sample with E then move | [6/6](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-52-44-569Z-88067/A05/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a05) |
| A06 | spend the single amber key at the lower lock | [5/5](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-52-52-621Z-88257/A06/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a06) |
| A07 | open at switch and walk through upper gate | [8/8](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-52-54-945Z-88312/A07/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a07) |
| A08 | small lateral adjustment then observe an emitter pulse stopped by cover | [6/6](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-52-56-487Z-88344/A08/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a08) |
| A09 | walk off high ledge and land below | [5/5](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-53-02-490Z-88456/A09/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a09) |
| A10 | walk into upper checkpoint registration area | [6/6](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-53-09-200Z-88605/A10/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-a10) |
| C01 | arrive at upper B and hold while crate remains on A | [9/9](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-53-12-303Z-88671/C01/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-c01) |
| C02 | arrive at planar B and hold while crate remains on A | [9/9](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-53-16-826Z-88736/C02/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-c02) |
| C03 | advance from the high dock as the gate opens | [10/11](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-53-21-442Z-88837/C03/report.json) | [10/11](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-00-28-080Z-96202/C03/report.json) | 3/3 | two verified arms | [11 items](items.md#reference-c03) |
| C05 | upper-floor approach and amber pickup | [8/8](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-53-56-554Z-89537/C05/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-c05) |
| C06 | craft just one kit from two materials then move away | [7/8](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-54-10-935Z-89734/C06/report.json) | [8/8](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-02-56-955Z-98261/C06/report.json) | 3/3 | two verified arms | [11 items](items.md#reference-c06) |
| C07 | enter upper trap then retry at saved checkpoint | [6/7](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-54-25-648Z-89931/C07/report.json) | [7/7](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-06-59-736Z-2116/C07/report.json) | 3/3 | two verified arms | [11 items](items.md#reference-c07) |
| C08 | raised shot disables target; not an exit crossing | [6/7](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-54-46-345Z-90341/C08/report.json) | [7/7](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-07-16-083Z-2276/C08/report.json) | 3/3 | two verified arms | [11 items](items.md#reference-c08) |
| C09 | attempt pickup through partition then walk into obstruction | [9/10](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-55-10-034Z-90886/C09/report.json) | [10/10](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-07-30-907Z-2550/C09/report.json) | 3/3 | two verified arms | [11 items](items.md#reference-c09) |
| C10 | retract bridge, then walk off unsupported edge | [7/7](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-55-39-703Z-91311/C10/report.json) | — | 3/3 | two verified arms | [11 items](items.md#reference-c10) |
| C12 | upper trap and local retry; not the power-and-relay exit journey | [7/12](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-55-51-767Z-91483/C12/report.json) | [12/12](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-08-49-086Z-3548/C12/report.json) | 3/3 | not matched | [11 items](items.md#reference-c12) |

### Generated comparators only

A07 and C06 are **assisted repairs** of failed high-effort submissions, not the original submissions and not the guide’s independent fresh generated cohort. C12 is the frozen Codex-001 build. Build hashes are checked before mixing any frames of a single version. Other tasks have **no generated-build measurement in this run**, not a generated score of zero.

| Task | Mechanism sampled | Fresh replay | Retest | Local milestone | Controlled choice pair | Item detail |
|---|---|---:|---:|---:|---|---|
| A07 | open at switch and walk through upper gate | [0/8](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-56-26-068Z-91978/submission/report.json) | [7/8](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-09-31-839Z-4431/submission/report.json) | 3/3 | two verified arms | [11 items](items.md#generated-a07) |
| C06 | craft just one kit from two materials then move away | [6/8](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-56-30-970Z-92062/submission/report.json) | [7/8](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-09-46-579Z-4714/submission/report.json) | 3/3 | two verified arms | [11 items](items.md#generated-c06) |
| C12 | upper trap and local retry; not the power-and-relay exit journey | [4/12](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T13-56-43-142Z-92150/submission/report.json) | [11/12](../../runs/pwb-exp-dec06/local/evaluator-cwd/runs/2026-12-06T14-09-58-593Z-5107/submission/report.json) | 3/3 | not matched | [11 items](items.md#generated-c12) |

### Runtime and limits

- A07 reference initial test: 222652 ms wall time, 24 ordinary crossings and 24 expiry-block-reopen crossings verified through return. Harness stopped; the gate had closed by the time the avatar was already back at the switch. This is not a confirmed game fault. [Raw session](../../runs/pwb-exp-dec06/local/soak/A07.json).
- A07 reference retest: 600062 ms wall time, 79 ordinary crossings and 79 expiry-block-reopen crossings verified through return. Completed the real-clock protocol. [Raw session](../../runs/pwb-exp-dec06/local/soak/A07-v2.json).
- Other tasks have no 10-minute real-clock result. Never add time across pages or count a local scenario load as a completed delivery. Learning requires an independently chosen change and a matched replay. Neither the reference nor generated controlled branches measure that.
- A08’s reference pulse clip captures a switch between only two distinct images. It supports a change-of-state observation, **not** a motion-quality grade. At a trap terminal a repeated tick is not extra motion. Local fixture comparisons do not establish a player’s perceived agency.
- Raw evidence is a single local-machine sample at 960×720 (some evaluator frames are element crops). The build hash covers artifact-directory bytes; the family reference server also resolves pinned Three.js and shared CSS from the checkout. No blind preference test, population estimate, or voluntary replay experiment.

### Reproduction and handoff

From the PWB root with the locked dependencies installed and Chrome available (`CHROME_PATH` overrides the executable). The collector never calls an API. Its `replay` command calls the existing family evaluators in a staging cwd so they only write beneath the owned run tree. Replays and clips reuse existing receipts; use an empty owned run tree for a new batch. Do not combine different scratch generations.

```sh
node scripts/experience/local-profiles.mjs replay
node scripts/experience/local-profiles.mjs capture
node scripts/experience/local-profiles.mjs compare
node scripts/experience/local-profiles.mjs retest
node scripts/experience/local-profiles.mjs soak   # A07 corrected real-clock protocol, ~10 min
node scripts/experience/local-profiles.mjs bundle
node scripts/experience/local-profiles.mjs seal     # new batch only; never reseal changed evidence
node scripts/experience/local-profiles.mjs report
node scripts/experience/local-profiles.mjs check
```

The simple batch indices use the requested absolute-path schema. For the local judge adapter, `runs/pwb-exp-dec06/local/packets/{reference,generated}/ID.json` also supplies the artifact version, series, actual ticks, and controlled pairs. `provenance-{reference,generated}.json` binds each image to artifact, task, source report or capture record, hash and dimensions. Repeated file entries with two roles are intentional; do not count them as independent frames. Source archives and locally observed outcomes stay separate in `results.json`.

### Audit exceptions and transport

The raw library status `unverified` includes both screenshot timeouts and intentionally deferred visual checks on external submissions; see the recorded reason for each case. Complete reports are validated independently of process exit. Retest evaluators terminated during teardown after a complete report was on disk (null exit code): reference C06, reference C09, generated C12. No first-pass result was overwritten. A model receipt can also contain a rejected item response: only its validated non-null grades are included.

The published [packet and provenance seal](../../runs/pwb-exp-dec06/local/submitted-sha256.json) protects the inputs. `node scripts/experience/local-profiles.mjs check --require-judges` fails if any expected receipt is absent or invalid. `node scripts/experience/local-profiles.mjs archive` packages the verified reports, deposited receipts, and their cited raw evidence, without collecting the environment or secrets. Extract from the PWB root; submitted packet paths refer to the original host, while provenance also supplies repo-relative paths.
