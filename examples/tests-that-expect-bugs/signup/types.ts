export interface Auth {
  signUp(email: string, password: string): void;
  /** Opens a link from the mailbox. The page behind it may ask for a password. */
  openLink(token: string, password: string): void;
  signIn(email: string, password: string): boolean;
}

/** Sends a link to the address. Only its owner can read it. */
export type SendLink = (email: string, token: string) => void;
