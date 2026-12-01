// Tier-0 tests: canned pal voices (jokes) are allowed here and nowhere else.
// Everything a test spawns inherits this, so e2e pals stay offline too.
process.env.PALS_CANNED = "1";
