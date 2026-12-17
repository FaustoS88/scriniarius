import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CookieOptions, Request, Response } from 'express';
import { Public } from './auth.guard';
import { AuthService, SESSION_COOKIE, SESSION_MS } from './auth.service';
import { SignInDto } from './dto/sign-in.dto';

// The page and the API share a site, so a strict cookie still goes with the page's requests and with a click on a file link
const cookie = (req: Request): CookieOptions => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: req.secure,
  path: '/',
});

@Controller('auth')
@Public()
@ApiForbiddenResponse({ description: 'Sent from a page at another address' })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Post('login')
  @HttpCode(204)
  @ApiConsumes('application/json', 'application/x-www-form-urlencoded')
  @ApiNoContentResponse({
    description: 'Signed in: the session cookie lasts seven days',
  })
  @ApiBadRequestResponse({ description: 'No password, or other fields' })
  @ApiUnauthorizedResponse({ description: 'Wrong password' })
  @ApiTooManyRequestsResponse({
    description: 'Five wrong passwords within a minute: try again in a minute',
  })
  signIn(
    @Body() body: SignInDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): void {
    const session = this.auth.signIn(body.password, req.ip ?? '');
    res.cookie(SESSION_COOKIE, session, { ...cookie(req), maxAge: SESSION_MS });
  }

  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'The session cookie is cleared' })
  signOut(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): void {
    res.clearCookie(SESSION_COOKIE, cookie(req));
  }
}
