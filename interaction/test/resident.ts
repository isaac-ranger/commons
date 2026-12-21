// In a test the host says you're a resident: the real launch of a seat is what sets this (interaction/world.ts, notResident).
// A preload, so a frozen test's own environment needn't change. Tests of the refusal set WALK_MODE themselves.
process.env.WALK_MODE = "resident";
