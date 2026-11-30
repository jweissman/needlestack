// Prints the public API surface, one export per line, for the `exports` pin.
const mod = await import("../src/widget.ts");
console.log(Object.keys(mod).sort().join("\n"));
