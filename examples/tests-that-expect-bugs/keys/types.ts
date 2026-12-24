export interface Key {
  scopes: string[];
  environment: 'test' | 'live';
  /** Milliseconds, or null for a key that never expires. */
  expiresAt: number | null;
}
