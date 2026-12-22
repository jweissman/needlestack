export const add = (basket: string[], fruit: string) => [...basket, fruit];
export const total = (prices: number[]) => prices.reduce((a, b) => a + b, 0);
