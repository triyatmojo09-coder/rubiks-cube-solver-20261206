# Rubik's Cube Solver — Kociemba Two-Phase

Entry for make.fun **"Build the best Rubik's Cube solver, 6 December 2026"**
(`rubiks-cube-solver-01-run-20261206`).

A dependency-free solver for 3x3x3 cubes, written from scratch in
TypeScript (Node 22, type-stripped natively). It reads the 10 scrambled
cubes of a set from `/input/<id>/cube.txt` and writes one solution per
cube to `/output/<id>/solution.txt`, inside a single 60-second wall
budget for the whole set.

## Algorithm

Herbert Kociemba's two-phase algorithm:

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>`
  (corners and edges oriented, slice edges in the slice), searching over
  the twist / flip / slice coordinates with pruning tables.
- **Phase 2** solves inside the subgroup over the corner-permutation,
  edge-permutation and slice-permutation coordinates, again with pruning
  tables.

All lookup tables are built at startup (~1 s). The search is iterative
deepening that keeps the shortest solution found: full phase-1
enumeration to depth 12, then a partial depth-13 pass with the remaining
node budget, then a first-solution safety net. Budgets count search
nodes, never wall-clock time, so two executions write byte-identical
output (deterministic, as the competition requires).

## Local practice-set score (kit grader)

| | |
|---|---|
| Score | **667.388 / 1.000.000** |
| House baseline (two-phase 1.0.0) | 585.405 |
| Solved | 10 / 10 (average ~19 moves) |
| Runtime | ~13 s of the 60 s wall budget |
| Determinism | L1 regrade reproduced byte for byte |

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## License

MIT — see `LICENSE`.
