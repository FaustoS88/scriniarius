import {
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'scriniarius_session';
export const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const LOCK_AFTER = 5;
const LOCK_MS = 60 * 1000;

// One account, whose password comes from .env and is checked against its argon2id hash; a session is its expiry signed
// with a random key made at each start, so a restart, password change included, ends every session
@Injectable()
export class AuthService {
  readonly pageOrigin: string;
  private readonly passwordHash: string;
  private readonly key: Buffer;
  private readonly failures = new Map<string, number[]>();
  private readonly lockedUntil = new Map<string, number>();

  constructor() {
    const password = Bun.env.SCRINIARIUS_PASSWORD;
    if (!password)
      throw new Error(
        'Set SCRINIARIUS_PASSWORD in .env: the API does not start without a password',
      );
    this.passwordHash = Bun.password.hashSync(password, 'argon2id');
    this.key = randomBytes(32);
    this.pageOrigin = new URL(
      Bun.env.PAGE_URL || 'http://localhost:5173',
    ).origin;
  }

  // Five wrong passwords from one IP address within a minute lock its login for the next minute; the check is synchronous,
  // so guesses sent at once still count one by one
  signIn(password: string, ip: string, now = Date.now()): string {
    if ((this.lockedUntil.get(ip) ?? 0) > now)
      throw new HttpException(
        'Too many wrong passwords: try again in a minute',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (!Bun.password.verifySync(password, this.passwordHash)) {
      this.forgetOld(now);
      const recent = [
        ...(this.failures.get(ip) ?? []).filter((t) => t > now - LOCK_MS),
        now,
      ];
      if (recent.length < LOCK_AFTER) this.failures.set(ip, recent);
      else {
        this.failures.delete(ip);
        this.lockedUntil.set(ip, now + LOCK_MS);
      }
      throw new UnauthorizedException('Wrong password');
    }
    this.failures.delete(ip);
    const expires = String(now + SESSION_MS);
    return `${expires}.${this.sign(expires)}`;
  }

  verify(session: string | undefined, now = Date.now()): boolean {
    const [expires, mac] = session?.split('.') ?? [];
    if (!expires || !mac || !(Number(expires) > now)) return false;
    const given = Buffer.from(mac);
    const expected = Buffer.from(this.sign(expires));
    return given.length === expected.length && timingSafeEqual(given, expected);
  }

  private sign(expires: string): string {
    return createHmac('sha256', this.key).update(expires).digest('base64url');
  }

  // Run on each wrong password: drops failures and locks older than a minute, so the maps keep only the addresses that failed in the minute before
  private forgetOld(now: number) {
    for (const [ip, times] of this.failures)
      if (times[times.length - 1] <= now - LOCK_MS) this.failures.delete(ip);
    for (const [ip, until] of this.lockedUntil)
      if (until <= now) this.lockedUntil.delete(ip);
  }
}
