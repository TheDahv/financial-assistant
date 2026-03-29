import MonarchMoney from "monarchmoney";
import { resolve } from "path";
import { existsSync, mkdirSync } from "fs";
import { homedir } from "os";

export interface MonarchAuthConfig {
  email: string;
  password?: string;
  mfaSecretKey?: string;
}

export class MonarchClient {
  private mm: MonarchMoney;
  private config: MonarchAuthConfig;

  constructor(config: MonarchAuthConfig) {
    // The library defaults to ~/.mm/session.json for persistent cache
    const defaultSessionDir = resolve(homedir(), ".mm");
    if (!existsSync(defaultSessionDir)) {
      mkdirSync(defaultSessionDir, { recursive: true, mode: 0o700 });
    }

    this.mm = new MonarchMoney({
      email: config.email,
      password: config.password,
      enablePersistentCache: true,
      baseURL: process.env.MONARCH_API_URL || "https://api.monarch.com",
    });

    this.config = config;
  }

  /**
   * Initializes the client by loading a saved session or performing a new login.
   */
  async initialize(): Promise<void> {
    // loadSession() returns boolean indicating if a valid session was loaded
    const hasSession = this.mm.loadSession();

    if (hasSession) {
      try {
        const isValid = await this.mm.validateSession();
        if (isValid) {
          console.log("Successfully loaded and validated Monarch session.");
          return;
        }
      } catch {
        console.warn("Session validation failed. Falling back to login");
      }
    }

    // Perform new login if no session or verification failed
    if (!this.config.password || !this.config.mfaSecretKey) {
      throw new Error(
        "Monarch login required but password or MFA secret is missing.",
      );
    }

    console.log("Logging into Monarch Money...");
    // The library handles MFA TOTP generation if mfaSecretKey is provided
    await this.mm.login({
      email: this.config.email,
      password: this.config.password,
      mfaSecretKey: this.config.mfaSecretKey,
      saveSession: true,
    });

    // Post-login validation: ensure session was actually persisted
    if (!this.mm.loadSession()) {
      throw new Error(
        "Monarch login succeeded but session failed to persist to disk.",
      );
    }

    console.log("Successfully logged into Monarch.");
  }

  /**
   * Proxy methods for common Monarch operations
   */
  async getAccounts() {
    return this.mm.accounts.getAll();
  }

  async getTransactions(
    options: {
      limit?: number;
      offset?: number;
      startDate?: string;
      endDate?: string;
    } = {},
  ) {
    return this.mm.transactions.getTransactions(options);
  }

  async getBudgets() {
    return this.mm.budgets.getBudgets();
  }

  async getCategories() {
    return this.mm.categories.getCategories();
  }

  /**
   * Closes the client and cleans up resources.
   */
  async close() {
    return this.mm.close();
  }

  // Access to the raw client if needed
  get rawClient(): MonarchMoney {
    return this.mm;
  }
}
