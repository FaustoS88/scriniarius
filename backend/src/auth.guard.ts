import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { AuthService, SESSION_COOKIE } from './auth.service';

const PUBLIC = 'public';
// A route that needs no session, such as signing in
export const Public = () => SetMetadata(PUBLIC, true);

export function sessionOf(req: Request): string | undefined {
  return req.headers.cookie
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
}

// On every route: a page at another address gets 403, even with the cookie; then a route that is not public needs a valid session
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly auth: AuthService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    // curl and a click on a link send no Origin; the API's own pages, such as /docs, send its own, in https too behind a proxy that ends TLS and keeps the Host header
    const origin = req.headers.origin;
    const host = req.get('host');
    if (
      origin !== undefined &&
      origin !== this.auth.pageOrigin &&
      origin !== `http://${host}` &&
      origin !== `https://${host}`
    )
      throw new ForbiddenException('Requests from this address are refused');
    if (
      this.reflector.getAllAndOverride<boolean>(PUBLIC, [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return true;
    if (!this.auth.verify(sessionOf(req)))
      throw new UnauthorizedException('Sign in first, at POST /auth/login');
    return true;
  }
}
