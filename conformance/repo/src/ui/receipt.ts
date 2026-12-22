import { total } from "../core/basket";
export const receipt = (prices: number[]) => `total ${total(prices)}`;
