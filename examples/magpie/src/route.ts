export const roads = (from: string, to: string) => (from === to ? [] : [from, to]);
export const sail = (port: string) => `${port} by sea`;
export const census = (shard: number) => [1, 2, 3, 4].filter((k) => k % 2 === shard % 2);
