import { wick } from "./wick.ts";

export const lamp = (draught: boolean) => ({ lit: !draught, ...wick() });
