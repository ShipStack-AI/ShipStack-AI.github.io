export type Features = Record<string, number>;

export const free: Features = { projects: 3 };
export const paid: Record<string, Features> = { price_pro: { projects: 100 } };

export const atLimit = (used: number, limit: number) => used >= limit;
