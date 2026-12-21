// Every test is in a scratch world unless it names one: a test must never find the real one by default (step 6, 11-03).
process.env.COMMONS_WORLD_STANDIN = "1";
