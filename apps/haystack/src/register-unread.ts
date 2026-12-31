// What this command could not read of the register, for whoever answers to say at the end. Apart from the reader, since every command asks and few read it.

import { forgetBetween } from "./stays.ts";

const notRead = new Map<string, string>();

/** Providers that a read of this command found no items from, each with why (NS-797): what was answered leaves them out. */
export const unreadProviders = (): string[] => [...notRead.values()];

/** A read found nothing from this provider, and why; or it found something (no `why`). The feature map's read says so too (NS-827). */
export const providerRead = (name: string, why?: string): void => void (why === undefined ? notRead.delete(`provider:${name}`) : notRead.set(`provider:${name}`, `provider:${name}: ${why}`));

const lostSources = new Map<string, string>();
forgetBetween(() => (notRead.clear(), lostSources.clear()));

/** Register files that a read of this command found gone or unreadable, each with what brings it back: what was answered leaves them out. */
export const unreadSources = (): string[] => [...lostSources.values()];
export const sourceLost = (source: string, why: string): void => void lostSources.set(source, `${source} ${why}`);
