import { afterEach, describe, expect, it } from 'bun:test';
import { HttpException, UnauthorizedException } from '@nestjs/common';
import { AuthService, SESSION_MS } from './auth.service';

const status = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as HttpException).getStatus();
  }
  return 'signed in';
};

describe('AuthService', () => {
  const withPassword = (password: string) => {
    Bun.env.SCRINIARIUS_PASSWORD = password;
    return new AuthService();
  };
  afterEach(() => (Bun.env.SCRINIARIUS_PASSWORD = 'test-password'));

  it('does not start without a password', () => {
    delete Bun.env.SCRINIARIUS_PASSWORD;
    expect(() => new AuthService()).toThrow('SCRINIARIUS_PASSWORD');
  });

  it('holds an argon2id hash of the password, not the password', () => {
    const fields = JSON.stringify(Object.values(withPassword('harbour')));

    expect(fields).toContain('$argon2id$');
    expect(fields).not.toContain('harbour');
  });

  it('accepts a session for seven days from signing in, and not after', () => {
    const auth = withPassword('harbour');
    const session = auth.signIn('harbour', 'ip', 0);

    expect(auth.verify(session, SESSION_MS - 1)).toBe(true);
    expect(auth.verify(session, SESSION_MS)).toBe(false);
  });

  it('refuses a session signed before a restart, even with the same password', () => {
    const auth = withPassword('harbour');
    const session = auth.signIn('harbour', 'ip');

    expect(auth.verify(session)).toBe(true);
    expect(withPassword('harbour').verify(session)).toBe(false);
  });

  it('refuses a session with another expiry, a missing signature or none at all', () => {
    const auth = withPassword('harbour');
    const [expires, mac] = auth.signIn('harbour', 'ip').split('.');

    expect(auth.verify(`${Number(expires) + 1}.${mac}`)).toBe(false);
    expect(auth.verify(expires)).toBe(false);
    expect(auth.verify(`${expires}.`)).toBe(false);
    expect(auth.verify(undefined)).toBe(false);
  });

  it('refuses a wrong password with 401', () => {
    expect(() => withPassword('harbour').signIn('lighthouse', 'ip')).toThrow(
      UnauthorizedException,
    );
  });

  it('locks an IP address after five wrong passwords within a minute, for the next minute, even with the right one', () => {
    const auth = withPassword('harbour');
    for (let t = 0; t < 5; t++)
      expect(status(() => auth.signIn('wrong', 'one', t * 1000))).toBe(401);

    expect(status(() => auth.signIn('harbour', 'one', 4000 + 59_999))).toBe(
      429,
    );
    expect(status(() => auth.signIn('harbour', 'other', 5000))).toBe(
      'signed in',
    );
    expect(status(() => auth.signIn('harbour', 'one', 4000 + 60_000))).toBe(
      'signed in',
    );
  });

  it('does not lock an IP address whose five wrong passwords are spread over more than a minute', () => {
    const auth = withPassword('harbour');
    for (let t = 0; t < 5; t++)
      expect(status(() => auth.signIn('wrong', 'one', t * 20_000))).toBe(401);

    expect(status(() => auth.signIn('harbour', 'one', 80_001))).toBe(
      'signed in',
    );
  });
});
